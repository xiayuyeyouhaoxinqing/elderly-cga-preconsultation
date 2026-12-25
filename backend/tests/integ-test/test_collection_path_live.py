"""实际Cookie/PG/Redis下验证标准采集与B7/B8路径限制一致。"""
import copy
import os

import pytest
from sqlalchemy import delete, func, select

from test_scale_release_live import release_context
from test_b16_collection_live import setup_b16
from test_standard_tools_live import SAMPLES
from app.models import (
    AssessmentFieldRevision, AssessmentInstance, AssessmentPathRevision,
    AssessmentSubmission, OperationAuditLog, base,
)

pytestmark = pytest.mark.skipif(
    os.getenv('TEST_WEEK2_LIVE_SERVICES') != '1', reason='需隔离PostgreSQL/Redis及实际职工会话',
)


def data(response):
    assert response.status_code == 200, response.text
    return response.json()['data']


@pytest.fixture
def path_context(release_context):
    client, _, accounts, headers = release_context
    task, path, *_ = setup_b16(release_context, ('b03', 'b06', 'b07', 'b08', 'b16', 'b17'))
    try:
        yield client, int(task), path, accounts, headers
    finally:
        # 只清理本fixture创建的任务版本；先删引用新版本，再删其旧筛查版本。
        with base.SessionLocal() as db:
            db.execute(delete(AssessmentFieldRevision).where(AssessmentFieldRevision.task_id == int(task)))
            ids = list(db.scalars(select(AssessmentPathRevision.id).where(
                AssessmentPathRevision.task_id == int(task),
            ).order_by(AssessmentPathRevision.version_no.desc())))
            for revision_id in ids:
                db.execute(delete(AssessmentPathRevision).where(AssessmentPathRevision.id == revision_id))
            db.execute(delete(OperationAuditLog).where(OperationAuditLog.operator_id.in_(accounts.values())))
            db.commit()


def screening(key, version=0, *, mobility=True, swallow=True, pressure=True, hearing='cga_b07'):
    return {
        'request_key': key, 'expected_version_no': version,
        'answers': {'mobility_difficulty': mobility, 'swallowing_screen_positive': swallow, 'pressure_injury_indicator': pressure},
        'hearing_choice': {'tool_code': hearing, 'reason_text': '合成：已核对本次听力工具选择'},
    }


def collection(client, path, headers, code, *, answers=None):
    tool = next(t for t in data(client.get(path + '/standard-tools', headers=headers)) if t['tool'] == code)
    if code == 'b16' and answers is None:
        answers = {q['code']: min(q['options'], key=lambda option: option['score'])['code']
                   for section in tool['sections'] for q in section['questions']}
    body = {
        'expected_version_hash': tool['version_hash'],
        'expected_submission_id': tool['latest_submission_id'],
        'answers': copy.deepcopy(SAMPLES[code][0] if answers is None else answers),
    }
    return f"{path}/standard-tools/{tool['instance_id']}", body


def submission_count(task):
    with base.SessionLocal() as db:
        return db.scalar(select(func.count()).select_from(AssessmentSubmission).join(
            AssessmentInstance, AssessmentInstance.id == AssessmentSubmission.assessment_instance_id,
        ).where(AssessmentInstance.task_id == task))


@pytest.mark.parametrize('code,changes', [
    ('b03', {'mobility': False}), ('b07', {'hearing': 'cga_b06'}),
    ('b16', {'pressure': False}), ('b17', {'swallow': False}),
])
def test_screened_out_tool_cannot_use_standard_collection(path_context, code, changes):
    client, task, path, _, h = path_context
    saved = data(client.put(path + '/screening', headers=h['N'], json=screening('exclude', **changes)))
    current = next(t for t in saved['tools'] if t['tool_code'] == 'cga_' + code)
    assert current['applicability'] == 'not_applicable' and current['collection_result'] is None
    route, body = collection(client, path, h['N'], code)
    rejected = client.post(route, headers=h['N'], json=body)
    assert rejected.status_code == 409, rejected.text
    assert submission_count(task) == 0
    assert client.post(path + '/field-records', headers=h['N'], json={
        'request_key': 'field-exclude', 'expected_version_no': 0, 'tool_code': 'cga_' + code,
        'payload': {'raw_values': body['answers']},
    }).status_code == 409
    # 路径只限制当前工具，不能阻断同任务其他适用工具。
    other_route, other_body = collection(client, path, h['N'], 'b08')
    data(client.post(other_route, headers=h['N'], json=other_body))
    assert submission_count(task) == 1
    # 新筛查明确恢复适用后可采集，不能永久锁住该工具。
    data(client.put(path + '/screening', headers=h['N'], json=screening('restore', saved['version_no'])))
    assert data(client.post(route, headers=h['N'], json=body))['answers'] == body['answers']
    assert submission_count(task) == 2


@pytest.mark.parametrize('disposition', ['refused', 'cannot_complete', 'not_applicable'])
def test_reviewed_disposition_stops_new_collection_but_preserves_history(path_context, disposition):
    client, task, path, accounts, h = path_context
    # 无路径时仍允许既有工具采集。随后建立路径和实际分派的审核医生。
    zero = {**SAMPLES['b08'][0], 'clock_correct': False, 'recall': 0}
    route, body = collection(client, path, h['N'], 'b08', answers=zero)
    original = data(client.post(route, headers=h['N'], json=body))
    saved = data(client.put(path + '/screening', headers=h['N'], json=screening('initial')))
    report = data(client.post('/api/report-versions/task/' + str(task), headers=h['N'], json={'limitations': '合成入口限制验收'}))
    data(client.post(f"/api/report-versions/{report['id']}/submit", headers=h['N'], json={
        'reviewer_id': accounts['D'], 'expected_hash': report['content_hash'],
    }))
    with base.SessionLocal() as db:
        screening_id = db.scalar(select(AssessmentPathRevision.id).where(AssessmentPathRevision.task_id == task))
    evidence = {'kind': 'screening_record', 'id': screening_id}
    decision = {
        'request_key': 'decision', 'expected_version_no': saved['version_no'], 'disposition': disposition,
        'reason_code': {'refused': 'declined', 'cannot_complete': 'equipment_unavailable', 'not_applicable': 'manual_not_applicable'}[disposition],
        'reason_text': '合成：本次已核对并记录停止该工具采集的原因', 'evidence_refs': [evidence],
    }
    if disposition == 'not_applicable':
        decision['rule_ref'] = f"{saved['path_version']}:manual:cga_b08"
    endpoint = path + '/tools/cga_b08/disposition'
    assert client.put(endpoint, headers=h['O'], json=decision).status_code == 403
    if disposition != 'not_applicable':
        pending = data(client.put(endpoint, headers=h['N'], json=decision))
        # 评估员记录的例外尚未审核，仍可补充采集。
        route, changed = collection(client, path, h['N'], 'b08', answers=zero)
        changed['clinical_note'] = '合成：例外待审核时补充说明'
        original = data(client.post(route, headers=h['N'], json=changed))
        decision.update(request_key='approved', expected_version_no=pending['version_no'])
    approved = data(client.put(endpoint, headers=h['D'], json=decision))
    baseline_count = submission_count(task)
    historical = data(client.get(path + '/tool-results', headers=h['N']))
    fresh_route, fresh_body = collection(client, path, h['N'], 'b08')
    fresh_body['clinical_note'] = '合成：应被拒绝的新提交'
    rejected = client.post(fresh_route, headers=h['N'], json=fresh_body)
    assert rejected.status_code == 409, rejected.text
    assert submission_count(task) == baseline_count
    assert data(client.get(path + '/tool-results', headers=h['N'])) == historical
    # 同内容旧请求重放不新增记录，审核后的处置也不删除原始结果。
    replay = body if disposition == 'not_applicable' else changed
    assert data(client.post(route, headers=h['N'], json=replay))['latest_submission_id'] == original['latest_submission_id']
    assert submission_count(task) == baseline_count
    item = next(t for t in approved['tools'] if t['tool_code'] == 'cga_b08')
    assert item['collection_result']['submission_id'] == original['latest_submission_id']
    assert item['collection_result']['total_score'] == 0
