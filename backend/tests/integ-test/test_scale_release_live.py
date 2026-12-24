"""真实PostgreSQL/Redis的上传、审核、并发与不可覆写验证。"""
import json
import os
from io import BytesIO
from datetime import UTC, datetime
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4
from zipfile import ZipFile

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, func

from app.configs.app_config import get_app_config
from app.main import create_app
from app.models import (AssessmentScale, AssessmentScaleVersion, AssessmentScaleReleaseEvent, AssessmentReportRevision,
                        AssessmentQuestion, StaffAccount, Patient, PatientEncounter, CareTask, AssessmentInstance)
from app.models import base
from app.services.patient_service import create_patient_session
from app.utils.password import hash_password

pytestmark = pytest.mark.skipif(os.getenv('TEST_WEEK2_LIVE_SERVICES') != '1', reason='需显式开启隔离服务')


@pytest.fixture
def release_context():
    cfg = get_app_config()
    assert cfg.database.host == '127.0.0.1' and cfg.database.db.startswith('cga_week2_test')
    prefix = 'REL' + uuid4().hex[:12].upper()
    accounts, headers = {}, {}
    with TestClient(create_app(), base_url='https://testserver') as client:
        with base.SessionLocal() as db:
            for suffix, role in [('C','config_admin'), ('D','doctor'), ('N','assessor'), ('O','doctor')]:
                row = StaffAccount(staff_no=prefix+suffix, staff_name='合成发布测试'+suffix,
                    role_code=role, password_hash=hash_password('release-synthetic-only'))
                db.add(row)
                db.flush()
                accounts[suffix] = row.id
            db.commit()
        try:
            assert client.get('/api/scale-releases').status_code == 401
            for suffix in accounts:
                client.cookies.clear()
                response = client.post('/api/auth/staff/login', json={'staff_no':prefix+suffix, 'password':'release-synthetic-only'})
                assert response.status_code == 200
                headers[suffix] = {'Cookie': '; '.join(f'{k}={v}' for k,v in client.cookies.items())}
            client.cookies.clear()
            yield client, prefix, accounts, headers
        finally:
            for header in headers.values(): client.post('/api/auth/staff/logout', headers=header)
            with base.SessionLocal() as db:
                patients = list(db.scalars(select(Patient.id).where(Patient.patient_no==prefix)))
                task_ids = select(CareTask.id).where(CareTask.patient_id.in_(patients))
                db.execute(delete(AssessmentReportRevision).where(AssessmentReportRevision.task_id.in_(task_ids)))
                db.execute(delete(AssessmentInstance).where(AssessmentInstance.task_id.in_(task_ids)))
                db.execute(delete(CareTask).where(CareTask.patient_id.in_(patients)))
                db.execute(delete(PatientEncounter).where(PatientEncounter.patient_id.in_(patients)))
                db.execute(delete(Patient).where(Patient.id.in_(patients)))
                scale_ids = list(db.scalars(select(AssessmentScale.id).where(AssessmentScale.scale_code.startswith(prefix))))
                ids = select(AssessmentScaleVersion.id).where(AssessmentScaleVersion.scale_id.in_(scale_ids))
                db.execute(delete(AssessmentScaleReleaseEvent).where(AssessmentScaleReleaseEvent.scale_version_id.in_(ids)))
                db.execute(delete(AssessmentScaleVersion).where(AssessmentScaleVersion.scale_id.in_(scale_ids)))
                db.execute(delete(AssessmentScale).where(AssessmentScale.id.in_(scale_ids)))
                db.execute(delete(StaffAccount).where(StaffAccount.id.in_(accounts.values())))
                db.commit()


def body(prefix):
    return {'format':'cga.scale.v1', 'scale_code':prefix, 'name':'合成流程量表', 'scale_type':'test',
        'source':'工程验证合成来源，无临床效力', 'sections':[{'code':'main','name':'工程分组','questions':[
            {'code':'q1','text':'工程验证条目','type':'single_choice','options':[
                {'code':'a','label':'选项甲','score':1},{'code':'b','label':'选项乙','score':0}]},
            {'code':'q2','text':'工程数值','type':'integer','minimum':1,'maximum':10}]}],
        'rules':[{'code':'low','minimum':0,'maximum':0,'result':'合成零分'},
                 {'code':'high','minimum':1,'result':'合成非零分'}]}


def command(detail, **changes):
    return dict(expected_event_id=detail['latest_event_id'], expected_content_hash=detail['content_hash'],
                comment='工程测试核对意见', **changes)


def test_live_upload_return_publish_and_old_version(release_context):
    client, prefix, accounts, headers = release_context
    path = '/api/scale-releases'
    assert client.get(path, headers=headers['N']).status_code == 403
    assert client.post(path, json=body(prefix), headers=headers['D']).status_code == 403
    assert client.post(path, content=b'x', headers={**headers['C'],'Content-Type':'application/json'}).status_code == 422
    assert client.post(path, content=b' '*(1024*1024+1), headers={**headers['C'],'Content-Type':'application/json'}).status_code == 413
    response = client.post(path, json=body(prefix), headers=headers['C'])
    assert response.status_code == 200, response.text
    draft = response.json()['data']
    version_path = f"{path}/{draft['id']}"
    assert draft['status'] == '草稿' and draft['upload_staff_id'] == accounts['C']
    assert draft['events'][0]['action'] == 'upload'
    assert client.post(version_path+'/publish', json=command(draft,clinical_source_confirmed=True), headers=headers['D']).status_code == 409
    config = client.get(f"/api/system-config/scales/{draft['scale_id']}", headers=headers['C']).json()['data']
    assert client.put(f"/api/system-config/scales/{draft['scale_id']}", json=config, headers=headers['C']).status_code == 409
    pending = client.post(version_path+'/submit', json=command(draft), headers=headers['C']).json()['data']
    assert pending['status'] == '审核中'
    assert client.post(version_path+'/publish', json=command(pending,clinical_source_confirmed=True), headers=headers['C']).status_code == 403
    # 同一上传职工即便改成医生，仍不能审核自己的版本。
    with base.SessionLocal() as db:
        db.get(StaffAccount, accounts['C']).role_code = 'doctor'
        db.commit()
    assert client.post(version_path+'/return', json=command(pending), headers=headers['C']).status_code == 403
    with base.SessionLocal() as db:
        db.get(StaffAccount, accounts['C']).role_code = 'config_admin'
        db.commit()
    returned = client.post(version_path+'/return', json=command(pending), headers=headers['D']).json()['data']
    assert returned['status'] == '草稿' and returned['events'][-1]['comment'] == '工程测试核对意见'
    assert client.post(version_path+'/submit', json=command(draft), headers=headers['C']).status_code == 409
    pending2 = client.post(version_path+'/submit', json=command(returned), headers=headers['C']).json()['data']
    assert client.post(version_path+'/publish', json=command(pending2), headers=headers['D']).status_code == 422
    published = client.post(version_path+'/publish', json=command(pending2,clinical_source_confirmed=True), headers=headers['D']).json()['data']
    assert published['status'] == '已发布'
    assert client.post(path, json=body(prefix), headers=headers['C']).json()['data']['status'] == '已发布'
    assert client.get(f"/api/scales/{draft['scale_id']}/preview", params={'version_code':draft['version_code']}, headers=headers['N']).status_code == 200
    with base.SessionLocal() as db:
        p = Patient(patient_no=prefix, patient_name='合成历史版本测试')
        db.add(p); db.flush()
        e = PatientEncounter(encounter_no=prefix, patient_id=p.id, admission_time=datetime.now(UTC), encounter_status='在院')
        db.add(e); db.flush()
        patient_id, encounter_id = p.id, e.id
        db.commit()
    task_request = {'patient_id': patient_id, 'encounter_id': encounter_id, 'scale_ids':[draft['scale_id']], 'collection_mode':'traditional_form'}
    task_response = client.post('/api/tasks', json=task_request, headers=headers['N'])
    assert task_response.status_code == 200, task_response.text
    old_task_id = task_response.json()['data']['task_id']
    with base.SessionLocal() as db:
        numeric = db.scalar(select(AssessmentQuestion).where(AssessmentQuestion.scale_version_id == draft['id'], AssessmentQuestion.question_code=='q2'))
        assert numeric.question_type == 'number' and numeric.value_precision == 0
        assert numeric.validation_rule == {'min':1,'max':10}
    changed = body(prefix)
    changed['sections'][0]['questions'][0]['text'] = '新版本条目'
    next_version = client.post(path, json=changed, headers=headers['C']).json()['data']
    np = f"{path}/{next_version['id']}"
    next_pending = client.post(np+'/submit', json=command(next_version), headers=headers['C']).json()['data']
    assert client.post(np+'/publish', json=command(next_pending,clinical_source_confirmed=True), headers=headers['D']).status_code == 200
    assert client.get(f"/api/scales/{draft['scale_id']}/preview", params={'version_code':draft['version_code']}, headers=headers['N']).status_code == 404
    assert client.get(f'/api/tasks/{old_task_id}/questionnaire', headers=headers['N']).status_code == 200
    new_task = client.post('/api/tasks', json=task_request, headers=headers['N']).json()['data']['task_id']
    with base.SessionLocal() as db:
        assert db.scalar(select(AssessmentInstance.scale_version_id).where(AssessmentInstance.task_id==old_task_id)) == draft['id']
        assert db.scalar(select(AssessmentInstance.scale_version_id).where(AssessmentInstance.task_id==new_task)) == next_version['id']
        old = db.get(AssessmentScaleVersion, draft['id'])
        assert old.expire_time is not None and old.scale_snapshot == published['snapshot']
        q = db.scalar(select(AssessmentQuestion).where(AssessmentQuestion.scale_version_id==draft['id'], AssessmentQuestion.question_code=='q1'))
        assert q.original_text == '工程验证条目'


def test_live_concurrent_upload_and_publication(release_context):
    client, prefix, _, headers = release_context
    def upload(_): return client.post('/api/scale-releases', json=body(prefix), headers=headers['C'])
    with ThreadPoolExecutor(max_workers=3) as pool: responses = list(pool.map(upload, range(3)))
    assert [r.status_code for r in responses] == [200]*3
    drafts = [r.json()['data'] for r in responses]
    assert len({d['id'] for d in drafts}) == 1
    assert all(len(d['events']) == 1 for d in drafts)
    path = f"/api/scale-releases/{drafts[0]['id']}"
    pending = client.post(path+'/submit', json=command(drafts[0]), headers=headers['C']).json()['data']
    def publish(_): return client.post(path+'/publish', json=command(pending,clinical_source_confirmed=True), headers=headers['D'])
    with ThreadPoolExecutor(max_workers=2) as pool: results = list(pool.map(publish, range(2)))
    assert sorted(r.status_code for r in results) == [200,409]
    with base.SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(AssessmentScaleReleaseEvent).where(
            AssessmentScaleReleaseEvent.scale_version_id==pending['id'], AssessmentScaleReleaseEvent.action=='publish')) == 1


@pytest.mark.parametrize(("filename", "selected", "total", "interpretation"), [
    ("b01.json", [1, 2, 2, 1, 1, 1, 3, 4, 4, 3], 40, "重度依赖"),
    ("b02.json", [1, 3, 2, 4, 3, 3, 1, 1], 6, "轻度依赖"),
    ("b04.json", [1], 4, "视力正常"),
    ("b04.json", [4], 1, "盲"),
    ("b06.json", [2], 3, "听力下降"),
    ("b06.json", [5], 0, "完全失聪"),
    ("b09.json", [1] * 14, 0, "得分越低，表明居家环境风险越大。"),
    ("b09.json", [2] * 14, 14, "得分越低，表明居家环境风险越大。"),
    ("b14.json", [1], 0, "无疼痛"),
    ("b14.json", [4], 3, "轻度疼痛"),
    ("b14.json", [5], 4, "中度疼痛"),
    ("b14.json", [7], 6, "中度疼痛"),
    ("b14.json", [8], 7, "重度疼痛"),
    ("b14.json", [11], 10, "重度疼痛"),
    ("b10.json", [1, 1, 1, 1, 1], 0, "无衰弱"),
    ("b10.json", [2, 2, 1, 1, 1], 2, "衰弱前期"),
    ("b10.json", [2, 2, 2, 1, 1], 3, "衰弱"),
    ("b10.json", [2, 2, 2, 2, 2], 5, "衰弱"),
    ("b11.json", [1, 1, 1, [1]], 0, "总分越高，表示尿失禁的程度越严重。"),
    ("b11.json", [6, 4, 11, [2, 3, 5]], 21, "总分越高，表示尿失禁的程度越严重。"),
    ("b16.json", [1, 1, 1, 1, 1, 1], 6, "极高度危险"),
    ("b16.json", [2, 2, 2, 1, 1, 1], 9, "极高度危险"),
    ("b16.json", [2, 2, 2, 2, 1, 1], 10, "高度危险"),
    ("b16.json", [2, 2, 2, 2, 2, 2], 12, "高度危险"),
    ("b16.json", [3, 2, 2, 2, 2, 2], 13, "中度危险"),
    ("b16.json", [3, 3, 2, 2, 2, 2], 14, "中度危险"),
    ("b16.json", [3, 3, 3, 2, 2, 2], 15, "低度危险"),
    ("b16.json", [3, 3, 3, 3, 3, 3], 18, "低度危险"),
    ("b16.json", [4, 3, 3, 3, 3, 3], 19, None),
    ("b16.json", [4, 4, 4, 4, 4, 3], 23, None),
])
def test_live_standard_draft_to_scored_questionnaire(
    release_context, monkeypatch, filename, selected, total, interpretation,
):
    from app.celery_app.tasks import nursing_plan_worker

    # 只隔离与计分无关的护理计划后台派发。
    monkeypatch.setattr(nursing_plan_worker, 'delay', lambda *_: None)
    client, prefix, _, headers = release_context
    filename = Path(__file__).resolve().parents[3] / 'frontend/public/scale-templates/wst888' / filename
    payload = json.loads(filename.read_text(encoding='utf-8'))
    payload['scale_code'] = prefix
    draft = client.post('/api/scale-releases', json=payload, headers=headers['C']).json()['data']
    version_path = f"/api/scale-releases/{draft['id']}"
    pending = client.post(version_path+'/submit', json=command(draft), headers=headers['C']).json()['data']
    published = client.post(version_path+'/publish', json=command(pending, clinical_source_confirmed=True), headers=headers['D'])
    assert published.status_code == 200, published.text

    with base.SessionLocal() as db:
        patient = Patient(patient_no=prefix, patient_name='合成标准计分验证')
        db.add(patient)
        db.flush()
        encounter = PatientEncounter(encounter_no=prefix, patient_id=patient.id,
                                     admission_time=datetime.now(UTC), encounter_status='在院')
        db.add(encounter)
        db.flush()
        patient_id, encounter_id = patient.id, encounter.id
        db.commit()
    task = client.post('/api/tasks', headers=headers['N'], json={
        'patient_id': patient_id, 'encounter_id': encounter_id, 'scale_ids': [draft['scale_id']],
        'collection_mode': 'traditional_form',
    })
    assert task.status_code == 200, task.text
    task_id = str(task.json()['data']['task_id'])
    token = create_patient_session(patient_id=patient_id, encounter_id=encounter_id)
    cookie = {'Cookie': f'{get_app_config().security.patient_session_cookie}={token}'}
    path = f'/api/tasks/{task_id}/questionnaire'
    try:
        questions = client.get(path, headers=cookie).json()['data']['questions']
        assert len(questions) == len(selected)
        answers = {str(q['id']): ([f'option_{i}' for i in selection] if isinstance(selection, list)
                                 else f'option_{selection}') for q, selection in zip(questions, selected)}
        # 缺项不得作为零分提交，尤其区分B.9全否和未作答。
        incomplete = dict(answers)
        incomplete.pop(str(questions[-1]['id']))
        missing = client.post(path+'/submit', headers=cookie, json={'task_id':task_id, 'answers':incomplete})
        assert missing.status_code == (403 if filename.name == 'b16.json' else 422), missing.text
        assert client.get(path, headers=cookie).json()['data']['scores'] == []
        response = client.post(path+'/submit', headers=cookie, json={'task_id':task_id, 'answers':answers})
        if filename.name == 'b16.json':
            assert response.status_code == 403, response.text
            tool = client.get(f'/api/tasks/{task_id}/standard-tools', headers=headers['N']).json()['data'][0]
            raw = {q['question_code']: answers[str(q['id'])] for q in questions}
            request = {'expected_version_hash': tool['version_hash'], 'expected_submission_id': None, 'answers': raw}
            collect_path = f"/api/tasks/{task_id}/standard-tools/{tool['instance_id']}"
            incomplete_raw = dict(raw); incomplete_raw.pop(questions[-1]['question_code'])
            assert client.post(collect_path, headers=headers['N'], json={**request, 'answers': incomplete_raw}).status_code == 422
            collected = client.post(collect_path, headers=headers['N'], json=request)
            assert collected.status_code == 200, collected.text
            response = client.get(path, headers=headers['N'])
        assert response.status_code == 200, response.text
        score = response.json()['data']['scores'][0]
        assert (score['total_score'], score['result_summary']) == (total, interpretation)
        persisted = client.get(path, headers=headers['N']).json()['data']['scores'][0]
        assert persisted == score
        if filename.name == 'b11.json':
            reread = client.get(path, headers=headers['N']).json()['data']
            context_question = next(q for q in reread['questions'] if q['question_code'] == 'leak_context')
            assert not context_question['scored']
            context_answer = next(a for a in reread['answers'] if a['question_code'] == 'leak_context')
            assert context_answer['clinical_score'] is None
            assert len(context_answer['selected_options']) == len(selected[-1])
        report = client.post(f'/api/report-versions/task/{task_id}', headers=headers['N'],
                             json={'limitations':'合成工程验证，未进行临床复核'})
        assert report.status_code == 200, report.text
        report_scale = report.json()['data']['report']['scales'][0]
        assert report_scale['version_code'] == draft['version_code']
        assert report_scale['version_hash'] == draft['content_hash']
        assert report_scale['version_source'] == payload['source']
        assert (report_scale['total_score'], report_scale['result_summary']) == (total, interpretation)
        if filename.name == 'b16.json' and total >= 19:
            assert report_scale['risk_level'] is None
            assert '复核' in report_scale['sections'][0]['section_name']
    finally:
        client.post('/api/patients/logout', headers=cookie)


def test_live_report_revision_and_concurrent_doctor_signing(release_context, monkeypatch):
    from app.celery_app.tasks import nursing_plan_worker

    monkeypatch.setattr(nursing_plan_worker, 'delay', lambda *_: None)
    client, prefix, accounts, headers = release_context
    draft = client.post('/api/scale-releases', json=body(prefix), headers=headers['C']).json()['data']
    scale_path = f"/api/scale-releases/{draft['id']}"
    pending = client.post(scale_path+'/submit', json=command(draft), headers=headers['C']).json()['data']
    assert client.post(scale_path+'/publish', json=command(pending, clinical_source_confirmed=True), headers=headers['D']).status_code == 200

    with base.SessionLocal() as db:
        patient = Patient(patient_no=prefix, patient_name='合成签署评估')
        db.add(patient)
        db.flush()
        encounter = PatientEncounter(encounter_no=prefix, patient_id=patient.id,
                                     admission_time=datetime.now(UTC), encounter_status='在院')
        db.add(encounter)
        db.flush()
        patient_id, encounter_id = patient.id, encounter.id
        db.commit()
    task = client.post('/api/tasks', json={
        'patient_id':patient_id, 'encounter_id':encounter_id, 'scale_ids':[draft['scale_id']],
        'collection_mode':'traditional_form',
    }, headers=headers['N']).json()['data']
    task_id = str(task['task_id'])
    token = create_patient_session(patient_id=patient_id, encounter_id=encounter_id)
    cookie = {'Cookie': f'{get_app_config().security.patient_session_cookie}={token}'}
    try:
        response = client.post(f'/api/tasks/{task_id}/questionnaire/submit', headers=cookie,
                               json={'task_id':task_id, 'answers':{'q1':'a', 'q2':5}})
        assert response.status_code == 200, response.text
    finally:
        client.post('/api/patients/logout', headers=cookie)

    versions = '/api/report-versions'
    task_versions = f'{versions}/task/{task_id}'
    assert client.get(f'{versions}/assigned', headers=headers['N']).status_code == 403
    draft_response = client.post(task_versions, headers=headers['N'], json={'limitations':'合成验证资料，尚未完成复核'})
    assert draft_response.status_code == 200, draft_response.text
    first = draft_response.json()['data']
    first_path = f"{versions}/{first['id']}"
    assert first['report']['scales'][0]['version_code'] == draft['version_code']
    assert first['report']['scales'][0]['version_hash'] == draft['content_hash']
    assert client.get(first_path+'/word', headers=headers['N']).status_code == 409
    assert client.get(first_path, headers=headers['C']).status_code == 403
    assert client.get(first_path, headers=headers['D']).status_code == 403
    assert client.post(first_path+'/submit', headers=headers['N'], json={
        'reviewer_id':accounts['D'], 'expected_hash':first['content_hash'],
    }).status_code == 200
    assert client.get(first_path, headers=headers['O']).status_code == 403
    assert client.get(f'{versions}/assigned', headers=headers['D']).json()['data'][0]['id'] == first['id']
    assert client.post(first_path+'/decision/return', headers=headers['D'], json={
        'expected_hash':first['content_hash'], 'note':'请完善数据限制',
    }).json()['data']['state'] == 'returned'
    second = client.post(task_versions, headers=headers['N'], json={
        'expected_previous_id':first['id'], 'revision_reason':'根据审核补充说明', 'limitations':'合成测试，未执行临床复核',
    }).json()['data']
    second_path = f"{versions}/{second['id']}"
    assert second['version_no'] == 2 and second['previous_revision_id'] == first['id']
    assert client.post(second_path+'/submit', headers=headers['N'], json={
        'reviewer_id':accounts['D'], 'expected_hash':second['content_hash'],
    }).status_code == 200
    sign = {'expected_hash':second['content_hash'], 'note':'工程验证签署意见', 'confirmed':True}
    assert client.post(second_path+'/decision/sign', headers=headers['N'], json=sign).status_code == 403
    assert client.post(second_path+'/decision/sign', headers=headers['D'], json={**sign,'confirmed':False}).status_code == 422

    def sign_report(_):
        return client.post(second_path+'/decision/sign', headers=headers['D'], json=sign)
    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(sign_report, range(2)))
    assert [response.status_code for response in results] == [200, 200]
    signed, retried = (response.json()['data'] for response in results)
    assert signed == retried
    assert signed['signed_staff_no'].endswith('D') and signed['signed_at']
    assert signed['signed_staff_name'] == '合成发布测试D'

    with base.SessionLocal() as db:
        db.get(StaffAccount, accounts['D']).staff_name = '签署后更名'
        db.commit()
    assert client.get(second_path, headers=headers['D']).json()['data'] == signed
    assert client.get(second_path+'/word', headers=headers['O']).status_code == 403
    word = client.get(second_path+'/word', headers=headers['N'])
    assert word.status_code == 200 and word.headers['cache-control'] == 'private, no-store'
    with ZipFile(BytesIO(word.content)) as archive:
        xml = archive.read('word/document.xml').decode()
    assert '合成发布测试D' in xml and '工程验证签署意见' in xml and '签署后更名' not in xml
    third = client.post(task_versions, headers=headers['N'], json={
        'expected_previous_id':second['id'], 'revision_reason':'启动下一版本',
    }).json()['data']
    assert third['version_no'] == 3
    third_path = f"{versions}/{third['id']}"
    assert client.post(third_path+'/submit', headers=headers['N'], json={
        'reviewer_id':accounts['D'], 'expected_hash':third['content_hash'],
    }).status_code == 200
    with base.SessionLocal() as db:
        instance = db.scalar(select(AssessmentInstance).where(AssessmentInstance.task_id == int(task_id)))
        instance.patient_name_snapshot = '合成信息更新'
        db.commit()
    assert client.post(third_path+'/decision/sign', headers=headers['D'], json={
        **sign, 'expected_hash':third['content_hash'],
    }).status_code == 409
    assert client.get(second_path, headers=headers['N']).json()['data'] == signed
