"""患者普通问卷实际Cookie/PG/Redis路径约束与历史保留。"""
import os

import pytest
from sqlalchemy import delete, select

from test_scale_release_live import release_context
from test_b16_collection_live import setup_b16, patient_cookie
from test_standard_tools_live import SAMPLES
from test_collection_path_live import data, submission_count
from app.models import AssessmentPathRevision, OperationAuditLog, base

pytestmark = pytest.mark.skipif(os.getenv('TEST_WEEK2_LIVE_SERVICES') != '1', reason='需隔离PG/Redis及患者会话')


@pytest.fixture
def patient_path(release_context, monkeypatch):
    from app.celery_app.tasks import nursing_plan_worker
    monkeypatch.setattr(nursing_plan_worker, 'delay', lambda *_: None)
    client, _, accounts, h = release_context
    task, path, q, drafts, _, pid, eid = setup_b16(release_context, ('b01', 'b06', 'b07', 'b13'))
    cookie = patient_cookie(pid, eid)
    try:
        yield client, int(task), path, q, drafts, accounts, h, cookie
    finally:
        client.post('/api/patients/logout', headers=cookie)
        with base.SessionLocal() as db:
            ids = list(db.scalars(select(AssessmentPathRevision.id).where(
                AssessmentPathRevision.task_id == int(task),
            ).order_by(AssessmentPathRevision.version_no.desc())))
            for revision_id in ids:
                db.execute(delete(AssessmentPathRevision).where(AssessmentPathRevision.id == revision_id))
            db.execute(delete(OperationAuditLog).where(OperationAuditLog.operator_id.in_(accounts.values())))
            db.commit()


def screen(client, path, h, *, insomnia=False, hearing='cga_b07', version=0):
    return data(client.put(path + '/screening', headers=h['N'], json={
        'request_key': f'screen-{version}', 'expected_version_no': version,
        'answers': {'insomnia_bother': insomnia},
        'hearing_choice': {'tool_code': hearing, 'reason_text': '合成：已核对本次听力筛查方式'},
    }))


def answers(q, drafts, codes=('b01', 'b06', 'b13')):
    by_scale = {d['scale_id']: code for code, d in drafts.items()}
    result = {}
    for question in q['questions']:
        code = by_scale[question['scale_id']]
        if code not in codes:
            continue
        result[str(question['id'])] = SAMPLES['b13'][0][question['question_code']] if code == 'b13' else min(
            question['options'], key=lambda option: option['clinical_score'],
        )['option_code']
    return result


@pytest.mark.parametrize('code', ['b06', 'b13'])
@pytest.mark.parametrize('method', ['draft', 'submit'])
def test_patient_cannot_write_excluded_tool_and_mixed_request_rolls_back(patient_path, code, method):
    client, task, path, q, drafts, _, h, cookie = patient_path
    screen(client, path, h, insomnia=code != 'b13', hearing='cga_b07' if code == 'b06' else 'cga_b06')
    route = path + '/questionnaire/' + method
    response = getattr(client, 'put' if method == 'draft' else 'post')(
        route, headers=cookie, json={'task_id': str(task), 'answers': answers(q, drafts)},
    )
    assert response.status_code == 409, response.text
    assert submission_count(task) == 0


def test_only_applicable_patient_tool_is_required_and_no_empty_excluded_submission(patient_path):
    client, task, path, q, drafts, _, h, cookie = patient_path
    screen(client, path, h)
    current = data(client.get(path + '/questionnaire', headers=cookie))
    assert all(question.get('collection_blocked') is True for question in current['questions']
               if question['scale_id'] in {drafts['b06']['scale_id'], drafts['b13']['scale_id']})
    submitted = data(client.post(path + '/questionnaire/submit', headers=cookie, json={
        'task_id': str(task), 'answers': answers(q, drafts, ('b01',)),
    }))
    assert submission_count(task) == 1
    results = data(client.get(path + '/tool-results', headers=h['N']))
    by_code = {r['standard_tool_code']: r for r in results}
    assert by_code['cga_b01']['total_score'] == 0
    assert by_code['cga_b06']['submission_id'] is None and by_code['cga_b13']['submission_id'] is None
    assert submitted['status'] == 'in_progress'  # 仍有专业工具和后续复核，不能冒认完成。


def test_blocking_preserves_prior_zero_answers_and_report_then_rescreen_allows_writing(patient_path):
    client, task, path, q, drafts, _, h, cookie = patient_path
    data(client.post(path + '/questionnaire/submit', headers=cookie, json={
        'task_id': str(task), 'answers': answers(q, drafts),
    }))
    old_results = data(client.get(path + '/tool-results', headers=h['N']))
    assert next(r for r in old_results if r['standard_tool_code'] == 'cga_b06')['total_score'] == 0
    report = data(client.post('/api/report-versions/task/' + str(task), headers=h['N'], json={'limitations': '合成历史保留验收'}))
    saved = screen(client, path, h)
    target = next(question for question in q['questions'] if question['scale_id'] == drafts['b06']['scale_id'])
    request = {'task_id': str(task), 'answers': {str(target['id']): target['options'][-1]['option_code']}}
    assert client.put(path + '/questionnaire/draft', headers=cookie, json=request).status_code == 409
    assert data(client.get(path + '/tool-results', headers=h['N'])) == old_results
    assert data(client.get(f"/api/report-versions/{report['id']}", headers=h['N'])) == report
    current = data(client.get(path + '/questionnaire', headers=cookie))
    question = next(item for item in current['questions'] if item['id'] == target['id'])
    assert question['collection_blocked'] is True
    assert any(answer['question_id'] == target['id'] for answer in current['answers'])
    screen(client, path, h, insomnia=True, hearing='cga_b06', version=saved['version_no'])
    restored = data(client.put(path + '/questionnaire/draft', headers=cookie, json=request))
    assert next(item for item in restored['questions'] if item['id'] == target['id'])['collection_blocked'] is False


@pytest.mark.parametrize('kind', ['refused', 'cannot_complete', 'not_applicable'])
def test_patient_respects_approved_disposition_but_pending_exception_does_not_block(patient_path, kind):
    client, task, path, q, drafts, accounts, h, cookie = patient_path
    saved = screen(client, path, h, insomnia=True, hearing='cga_b06')
    report = data(client.post('/api/report-versions/task/' + str(task), headers=h['N'], json={'limitations': '合成处置验收'}))
    data(client.post(f"/api/report-versions/{report['id']}/submit", headers=h['N'], json={
        'reviewer_id': accounts['D'], 'expected_hash': report['content_hash'],
    }))
    reason = {'refused': 'declined', 'cannot_complete': 'equipment_unavailable', 'not_applicable': 'manual_not_applicable'}[kind]
    with base.SessionLocal() as db:
        evidence_id = db.scalar(select(AssessmentPathRevision.id).where(AssessmentPathRevision.task_id == task))
    decision = {'request_key': 'decision', 'expected_version_no': saved['version_no'], 'disposition': kind,
                'reason_code': reason, 'reason_text': '合成：职工核对处置原因', 'evidence_refs': [{'kind': 'screening_record', 'id': evidence_id}]}
    route = path + '/tools/cga_b13/disposition'
    body = {'task_id': str(task), 'answers': answers(q, drafts)}
    if kind == 'not_applicable':
        decision['rule_ref'] = f"{saved['path_version']}:manual:cga_b13"
    else:
        pending = data(client.put(route, headers=h['N'], json=decision))
        data(client.put(path + '/questionnaire/draft', headers=cookie, json=body))
        decision.update(request_key='approve', expected_version_no=pending['version_no'])
    data(client.put(route, headers=h['D'], json=decision))
    before = submission_count(task)
    response = client.put(path + '/questionnaire/draft', headers=cookie, json=body)
    assert response.status_code == 409, response.text
    assert submission_count(task) == before


def test_no_patient_collectible_tool_does_not_create_fake_submission(patient_path):
    client, task, path, _, _, accounts, h, cookie = patient_path
    saved = screen(client, path, h)
    report = data(client.post('/api/report-versions/task/' + str(task), headers=h['N'], json={'limitations': '合成全量排除验收'}))
    data(client.post(f"/api/report-versions/{report['id']}/submit", headers=h['N'], json={
        'reviewer_id': accounts['D'], 'expected_hash': report['content_hash'],
    }))
    with base.SessionLocal() as db:
        evidence_id = db.scalar(select(AssessmentPathRevision.id).where(AssessmentPathRevision.task_id == task))
    data(client.put(path + '/tools/cga_b01/disposition', headers=h['D'], json={
        'request_key': 'exclude-last', 'expected_version_no': saved['version_no'],
        'disposition': 'not_applicable', 'reason_code': 'manual_not_applicable',
        'reason_text': '合成：本次无需患者填写剩余工具', 'rule_ref': f"{saved['path_version']}:manual:cga_b01",
        'evidence_refs': [{'kind': 'screening_record', 'id': evidence_id}],
    }))
    current = data(client.get(path + '/questionnaire', headers=cookie))
    assert all(q['staff_only'] or q['collection_blocked'] for q in current['questions'])
    for action in [client.put, client.post]:
        suffix = '/draft' if action == client.put else '/submit'
        response = action(path + '/questionnaire' + suffix, headers=cookie, json={'task_id': str(task), 'answers': {}})
        assert response.status_code == 409, response.text[:500]
    assert submission_count(task) == 0
