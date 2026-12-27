"""四项专业采集、受保护附件、核验和报告的真实PG/Redis联合验收。"""
import copy
import os
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from zipfile import ZipFile

import pytest
from sqlalchemy import delete, func, select

from test_scale_release_live import release_context
from test_b16_collection_live import setup_b16, patient_cookie
from test_collection_path_live import data
from test_standard_tools_live import SAMPLES
from app.configs.app_config import get_app_config
from app.models import (
    AssessmentFieldRevision, AssessmentInstance, AssessmentPathRevision, AssessmentReportRevision,
    CareTask, OperationAuditLog, Patient, PatientEncounter, ProtectedFile, base,
)
from app.services import file_storage_service

pytestmark = pytest.mark.skipif(os.getenv('TEST_WEEK2_LIVE_SERVICES') != '1', reason='需隔离PG/Redis及受保护文件目录')
CODES = ('b03', 'b07', 'b08', 'b17')
CONTENT = '合成现场操作证据；只验证工程通路，不作为实际临床测试。'.encode('utf8')


@pytest.fixture
def evidence_context(release_context, monkeypatch, tmp_path):
    client, prefix, accounts, h = release_context
    monkeypatch.setattr(get_app_config().files, 'root_dir', str(tmp_path))
    task, path, _, drafts, _, pid, eid = setup_b16(release_context, CODES)
    owned_tasks, extra_patients = {int(task)}, []
    cookie = patient_cookie(pid, eid)
    report = data(client.post('/api/report-versions/task/' + task, headers=h['N'], json={'limitations': '合成联合验收，非临床记录'}))
    data(client.post(f"/api/report-versions/{report['id']}/submit", headers=h['N'], json={
        'reviewer_id': accounts['D'], 'expected_hash': report['content_hash'],
    }))
    state = dict(client=client, prefix=prefix, accounts=accounts, h=h, task=int(task), path=path, pid=pid, eid=eid,
                 cookie=cookie, report=report, root=tmp_path, owned_tasks=owned_tasks, extra_patients=extra_patients, drafts=drafts)
    try:
        yield state
    finally:
        client.post('/api/patients/logout', headers=cookie)
        with base.SessionLocal() as db:
            rows = list(db.scalars(select(ProtectedFile).where(ProtectedFile.task_id.in_(owned_tasks))))
            for row in rows:
                target = (tmp_path / row.storage_key).resolve()
                assert target.is_relative_to(tmp_path.resolve())
                target.unlink(missing_ok=True)
            db.execute(delete(AssessmentFieldRevision).where(AssessmentFieldRevision.task_id.in_(owned_tasks)))
            ids = list(db.scalars(select(AssessmentPathRevision.id).where(AssessmentPathRevision.task_id.in_(owned_tasks))
                                  .order_by(AssessmentPathRevision.version_no.desc())))
            for revision_id in ids:
                db.execute(delete(AssessmentPathRevision).where(AssessmentPathRevision.id == revision_id))
            db.execute(delete(ProtectedFile).where(ProtectedFile.task_id.in_(owned_tasks)))
            db.execute(delete(AssessmentReportRevision).where(AssessmentReportRevision.task_id.in_(owned_tasks)))
            db.execute(delete(AssessmentInstance).where(AssessmentInstance.task_id.in_(owned_tasks)))
            db.execute(delete(CareTask).where(CareTask.id.in_(owned_tasks)))
            db.execute(delete(OperationAuditLog).where(OperationAuditLog.operator_id.in_(accounts.values())))
            if extra_patients:
                db.execute(delete(PatientEncounter).where(PatientEncounter.patient_id.in_(extra_patients)))
                db.execute(delete(Patient).where(Patient.id.in_(extra_patients)))
            db.commit()


def upload(s, key='file-1', content=CONTENT, *, task=None, headers=None, name='合成记录.txt', media='text/plain'):
    return s['client'].post('/api/files', headers={**(headers if headers is not None else s['h']['N']), 'Idempotency-Key': key},
        data={'task_id': str(task or s['task']), 'category': 'field_evidence'}, files={'file': (name, content, media)})


def field_body(code, file, key='field-create'):
    raw = copy.deepcopy(SAMPLES[code][0])
    measure = {'b03': ('walk1', 4.81), 'b07': ('left', 2), 'b08': ('recall', 1), 'b17': ('seconds', 5)}[code]
    return {'request_key': key, 'expected_version_no': 0, 'tool_code': 'cga_' + code,
        'payload': {'raw_values': raw, 'repeated_measurements': [
            {'question_code': measure[0], 'value': measure[1], 'measured_at': '2026-12-25T09:00:00+08:00'}]},
        'restrictions': [f'合成限制-{code}：仅工程验收，不代表实际临床检查。'],
        'evidence_refs': [{'kind': 'protected_file', 'id': file['id']}]}


def submit(s, row):
    return data(s['client'].post(f"/api/field-records/{row['id']}/submit", headers=s['h']['N'], json={
        'request_key': f"submit-{row['version_no']}-{row['id']}", 'expected_version_no': row['version_no']}))


def decide(s, row, action='confirm', *, key='decide'):
    return s['client'].post(f"/api/field-records/{row['id']}/decision/{action}", headers=s['h']['D'], json={
        'request_key': key, 'expected_version_no': row['version_no'], 'note': '合成：已核对本版本资料或退回补正原因'})


def test_four_tools_collection_evidence_and_frozen_report(evidence_context):
    s = evidence_context; client, h, path = s['client'], s['h'], s['path']
    contract = data(client.get('/api/standard-tools/execution-contract', headers=h['N']))
    instructions = {t['tool_code']: ' '.join(section['name'] for section in t['sections']) for t in contract['tools']}
    for code, phrases in {'b03': ['4 m', '0.01'], 'b07': ['两侧各4词', '一臂'],
                          'b08': ['纸上画钟'], 'b17': ['30 ml', '专业人员']}.items():
        assert all(phrase in instructions['cga_' + code] for phrase in phrases), code
    data(client.put(path + '/screening', headers=h['N'], json={
        'request_key': 'screen', 'expected_version_no': 0,
        'answers': {'mobility_difficulty': True, 'swallowing_screen_positive': True},
        'hearing_choice': {'tool_code': 'cga_b07', 'reason_text': '合成：核对耳语试验适用性'}}))
    file = data(upload(s))
    confirmed_rows = []
    for code in CODES:
        body = field_body(code, file, key=f'create-{code}')
        created = data(client.post(path + '/field-records', headers=h['N'], json=body))
        assert data(client.post(path + '/field-records', headers=h['N'], json=body))['id'] == created['id']
        assert created['payload'] == body['payload']
        submitted = submit(s, created)
        assert submitted['payload'] == body['payload'] and submitted['evidence_refs'] == body['evidence_refs']
        pending = next(t for t in data(client.get(path + '/progress', headers=h['N']))['tools'] if t['tool_code'] == 'cga_' + code)
        assert pending['collection_result'] is None and pending['collection_state'] == 'pending_review'
        assert client.post(f"/api/field-records/{submitted['id']}/decision/confirm", headers=h['N'], json={
            'request_key': 'unauthorized', 'expected_version_no': submitted['version_no'], 'note': '合成越权'}).status_code == 403
        confirmed = data(decide(s, submitted, key=f'confirm-{code}'))
        assert confirmed['state'] == 'confirmed' and confirmed['operator']['staff_id'] == s['accounts']['D']
        assert confirmed['evidence_files'][0]['sha256'] == file['sha256']
        assert data(decide(s, submitted, key=f'confirm-{code}'))['id'] == confirmed['id']
        # 核验现场资料不自动创造固定计分，仍由正式采集接口写入。
        before = next(r for r in data(client.get(path + '/tool-results', headers=h['N'])) if r['standard_tool_code'] == 'cga_' + code)
        assert before['submission_id'] is None
        tool = next(t for t in data(client.get(path + '/standard-tools', headers=h['N'])) if t['tool'] == code)
        saved = data(client.post(f"{path}/standard-tools/{tool['instance_id']}", headers=h['N'], json={
            'expected_version_hash': tool['version_hash'], 'expected_submission_id': None,
            'answers': body['payload']['raw_values']}))
        assert saved['total_score'] == SAMPLES[code][1]
        assert SAMPLES[code][2] in saved['result_summary']
        assert saved['answers'] == body['payload']['raw_values']
        history = data(client.get(f"/api/field-records/{created['id']}/history", headers=h['N']))
        assert [r['state'] for r in history] == ['confirmed', 'submitted', 'draft']
        assert all(r['payload'] == body['payload'] for r in history)
        assert history[-1]['capabilities']['can_edit'] is False
        confirmed_rows.append(confirmed)
    # 旧报告与现状不一致，不能直接签署。
    stale = client.post(f"/api/report-versions/{s['report']['id']}/decision/sign", headers=h['D'], json={
        'expected_hash': s['report']['content_hash'], 'confirmed': True, 'note': '合成核对'})
    assert stale.status_code == 409, stale.text[:500]
    data(client.post(f"/api/report-versions/{s['report']['id']}/decision/return", headers=h['D'], json={
        'expected_hash': s['report']['content_hash'], 'note': '合成：采集及现场记录已更新'}))
    fresh = data(client.post('/api/report-versions/task/' + str(s['task']), headers=h['N'], json={
        'expected_previous_id': s['report']['id'], 'revision_reason': '合成：冻结四工具联合结果', 'limitations': '纯工程合成，不可用于临床'}))
    findings = fresh['report']['workflow_findings']
    assert {r['reference_id'] for r in findings if r['source'] == 'field_record'} == {r['id'] for r in confirmed_rows}
    data(client.post(f"/api/report-versions/{fresh['id']}/submit", headers=h['N'], json={
        'reviewer_id': s['accounts']['D'], 'expected_hash': fresh['content_hash']}))
    signed = data(client.post(f"/api/report-versions/{fresh['id']}/decision/sign", headers=h['D'], json={
        'expected_hash': fresh['content_hash'], 'confirmed': True, 'note': '合成系统内确认，非真实临床签署'}))
    word = client.get(f"/api/report-versions/{fresh['id']}/word", headers=h['N'])
    assert word.status_code == 200
    with ZipFile(BytesIO(word.content)) as archive:
        text = archive.read('word/document.xml').decode('utf8')
    assert all(f'合成限制-{code}' in text for code in CODES)
    later = field_body('b07', file, key='later'); later['restrictions'] = ['合成：签署之后新增限制']
    submit(s, data(client.post(path + '/field-records', headers=h['N'], json=later)))
    assert data(client.get(f"/api/report-versions/{fresh['id']}", headers=h['N'])) == signed
    with ZipFile(BytesIO(client.get(f"/api/report-versions/{fresh['id']}/word", headers=h['N']).content)) as archive:
        assert '签署之后新增限制' not in archive.read('word/document.xml').decode('utf8')


def test_file_upload_retry_permissions_and_cross_scope_evidence(evidence_context):
    s = evidence_context; client, h = s['client'], s['h']
    for headers, status in [({}, 401), (s['cookie'], 401), (h['C'], 403), (h['O'], 403), (h['D'], 403)]:
        assert upload(s, headers=headers).status_code == status
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: upload(s, key='parallel'), range(2)))
    first, second = [data(r) for r in responses]
    assert first['id'] == second['id']
    assert upload(s, key='parallel', content=b'different synthetic bytes').status_code == 409
    route = f"/api/files/{first['file_no']}/download"
    for headers, status in [({}, 401), (s['cookie'], 401), (h['C'], 403), (h['O'], 403)]:
        assert client.get(route, headers=headers).status_code == status
    for headers in [h['N'], h['D']]:
        downloaded = client.get(route, headers=headers)
        assert downloaded.status_code == 200 and downloaded.content == CONTENT
        assert downloaded.headers['cache-control'] == 'private, no-store'
    # 同一患者的另一任务以及另一个患者的任务，即使录入者均有权限也不能借用附件。
    with base.SessionLocal() as db:
        p = Patient(patient_no=s['prefix'] + '-OTHER', patient_name='合成其他患者'); db.add(p); db.flush()
        original = db.get(PatientEncounter, s['eid'])
        encounter = PatientEncounter(patient_id=p.id, encounter_no=s['prefix']+'-OTHER', encounter_status='在院', admission_time=original.admission_time)
        db.add(encounter); db.flush(); extra_pid, extra_eid = p.id, encounter.id; db.commit()
    s['extra_patients'].append(extra_pid)
    for pid, eid in [(s['pid'], s['eid']), (extra_pid, extra_eid)]:
        created = data(client.post('/api/tasks', headers=h['N'], json={
            'patient_id': pid, 'encounter_id': eid, 'scale_ids': [s['drafts']['b07']['scale_id']], 'collection_mode': 'traditional_form'}))
        s['owned_tasks'].add(created['task_id'])
        response = client.post(f"/api/tasks/{created['task_id']}/field-records", headers=h['N'], json=field_body('b07', first))
        assert response.status_code == 403, response.text[:500]
    invalid = field_body('b07', first); invalid['evidence_refs'] *= 2
    assert client.post(s['path'] + '/field-records', headers=h['N'], json=invalid).status_code == 422
    invalid['evidence_refs'] = [first['id']]
    assert client.post(s['path'] + '/field-records', headers=h['N'], json=invalid).status_code == 422
    with base.SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(ProtectedFile).where(ProtectedFile.task_id == s['task'])) == 1


@pytest.mark.parametrize('broken', ['missing', 'replaced', 'retired'])
def test_unavailable_evidence_rejected_and_can_return_for_correction(evidence_context, broken):
    s = evidence_context; client, h = s['client'], s['h']
    file = data(upload(s)); body = field_body('b07', file)
    submitted = submit(s, data(client.post(s['path'] + '/field-records', headers=h['N'], json=body)))
    with base.SessionLocal() as db:
        stored = db.get(ProtectedFile, file['id']); target = s['root'] / stored.storage_key
        if broken == 'retired': stored.deleted = 1; db.commit()
    if broken == 'missing': target.unlink()
    elif broken == 'replaced': target.write_bytes(b'X' * len(CONTENT))  # 同长度替换，不能仅靠长度判断内容未变。
    expected = {'missing':404, 'replaced':409, 'retired':403}[broken]
    denied = decide(s, submitted)
    assert denied.status_code == expected, denied.text[:500]
    download_status = 404 if broken == 'retired' else expected
    assert client.get(f"/api/files/{file['file_no']}/download", headers=h['N']).status_code == download_status
    retry = upload(s)
    assert retry.status_code == expected  # 原键重放不伪装已恢复，不修补历史附件。
    assert data(client.get(f"/api/field-records/{submitted['id']}/history", headers=h['N']))[0]['state'] == 'submitted'
    returned = data(decide(s, submitted, action='return', key='return-unavailable'))
    assert returned['state'] == 'returned' and returned['evidence_refs'] == body['evidence_refs']
    new_file = data(upload(s, key='replacement'))
    correction = {k: v for k, v in body.items() if k != 'tool_code'}
    correction.update(request_key='correct', expected_version_no=returned['version_no'], evidence_refs=[{'kind':'protected_file','id':new_file['id']}])
    corrected = data(client.put(f"/api/field-records/{returned['id']}", headers=h['N'], json=correction))
    confirmed = data(decide(s, submit(s, corrected), key='confirm-new-file'))
    assert confirmed['evidence_refs'][0]['id'] == new_file['id'] != file['id']


@pytest.mark.parametrize('code', CODES)
def test_invalid_measurement_rejected_without_new_revision(evidence_context, code):
    s = evidence_context; file = data(upload(s)); body = field_body(code, file)
    invalid = copy.deepcopy(body)
    measurement = invalid['payload']['repeated_measurements'][0]
    measurement['value'] = True  # 布尔值不是测量数值。
    rejected = s['client'].post(s['path'] + '/field-records', headers=s['h']['N'], json=invalid)
    assert rejected.status_code == 422, rejected.text[:500]
    invalid = copy.deepcopy(body); invalid['payload']['repeated_measurements'][0]['question_code'] = 'unknown'
    assert s['client'].post(s['path'] + '/field-records', headers=s['h']['N'], json=invalid).status_code == 422
    invalid = copy.deepcopy(body); invalid['payload']['repeated_measurements'][0]['value'] = 100000
    assert s['client'].post(s['path'] + '/field-records', headers=s['h']['N'], json=invalid).status_code == 422
    with base.SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(AssessmentFieldRevision).where(AssessmentFieldRevision.task_id == s['task'])) == 0


def test_concurrent_confirmation_creates_one_revision(evidence_context):
    s = evidence_context; file = data(upload(s))
    submitted = submit(s, data(s['client'].post(s['path'] + '/field-records', headers=s['h']['N'], json=field_body('b07', file))))
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda key: decide(s, submitted, key=key), ['confirm-a', 'confirm-b']))
    assert sorted(r.status_code for r in responses) == [200, 409]
    history = data(s['client'].get(f"/api/field-records/{submitted['id']}/history", headers=s['h']['N']))
    assert [r['state'] for r in history] == ['confirmed', 'submitted', 'draft']


def test_invalid_uploads_leave_no_file(evidence_context, monkeypatch):
    s = evidence_context
    monkeypatch.setattr(get_app_config().files, 'max_bytes', len(CONTENT) + 2)
    for key, content, media, status in [
        ('empty', b'', 'text/plain', 422), ('large', b'X' * (len(CONTENT)+3), 'text/plain', 413),
        ('unsupported', b'test', 'application/zip', 422), ('mismatch', b'not a PNG', 'image/png', 422),
        ('null', b'null\x00text', 'text/plain', 422),
    ]:
        response = upload(s, key=key, content=content, media=media)
        assert response.status_code == status, response.text[:500]
    assert not any(path.is_file() for path in s['root'].rglob('*'))
    with base.SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(ProtectedFile).where(ProtectedFile.task_id == s['task'])) == 0


def test_incomplete_measurement_needs_reason_and_does_not_become_zero(evidence_context):
    s = evidence_context; client, h = s['client'], s['h']; file = data(upload(s))
    data(client.put(s['path'] + '/screening', headers=h['N'], json={
        'request_key': 'screen', 'expected_version_no': 0,
        'answers': {'mobility_difficulty': True, 'swallowing_screen_positive': True},
        'hearing_choice': {'tool_code': 'cga_b07', 'reason_text': '合成：选择听力工具'}}))
    body = field_body('b17', file); body['payload'] = {'raw_values': {}, 'repeated_measurements': []}; body['restrictions'] = []
    draft = data(client.post(s['path'] + '/field-records', headers=h['N'], json=body))
    denied = client.post(f"/api/field-records/{draft['id']}/submit", headers=h['N'], json={'request_key': 'empty', 'expected_version_no': 1})
    assert denied.status_code == 422
    correction = {k:v for k,v in body.items() if k != 'tool_code'}
    correction.update(request_key='limitation', expected_version_no=1, restrictions=['合成：现场条件不满足，未实施饮水测试'])
    corrected = data(client.put(f"/api/field-records/{draft['id']}", headers=h['N'], json=correction))
    confirmed = data(decide(s, submit(s, corrected)))
    decision = {'request_key': 'cannot-complete', 'expected_version_no': 1, 'disposition':'cannot_complete',
                'reason_code':'cannot_obtain_measurement', 'reason_text':'合成：安全条件不足，未取得测量值',
                'evidence_refs':[{'kind':'field_record','id':confirmed['id']}]}
    endpoint = s['path'] + '/tools/cga_b17/disposition'
    pending = data(client.put(endpoint, headers=h['N'], json=decision))
    decision.update(request_key='approve', expected_version_no=pending['version_no'])
    approved = data(client.put(endpoint, headers=h['D'], json=decision))
    tool = next(t for t in approved['tools'] if t['tool_code'] == 'cga_b17')
    assert tool['collection_result'] is None
    assert tool['disposition']['evidence_refs'] == [{'kind':'field_record','id':confirmed['id']}]
    results = data(client.get(s['path'] + '/tool-results', headers=h['N']))
    result = next(t for t in results if t['standard_tool_code'] == 'cga_b17')
    assert result['submission_id'] is None and result['total_score'] is None
