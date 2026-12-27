"""完整应用、独立真实Cookie会话与PG行锁下的B/C业务并发。"""
import os
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from io import BytesIO
from threading import Barrier, Event

import pytest
from pypdf import PdfReader
from sqlalchemy import delete, func, select

from test_scale_release_live import release_context
from test_bc_business_live import bc_context
from test_collection_path_live import data
from app.models import (base, AssessmentSubmission, CareTask, InterventionPlanVersion, OperationAuditLog,
                        PatientEncounter, ProtectedFile, ReassessmentBatch, ReportExportJob)
from app.services import questionnaire_service, reassessment_service, report_archive_service

pytestmark = pytest.mark.skipif(os.getenv('TEST_WEEK2_LIVE_SERVICES') != '1', reason='需隔离PG/Redis')


@pytest.fixture
def concurrent_context(bc_context):
    s = bc_context; client = s['client']; headers = {}
    try:
        for name in ('N1', 'N2', 'D1', 'D2'):
            client.cookies.clear()
            data(client.post('/api/auth/staff/login', json={
                'staff_no': s['prefix'] + name[0], 'password': 'release-synthetic-only'}))
            headers[name] = {'Cookie': '; '.join(f'{k}={v}' for k, v in client.cookies.items())}
        client.cookies.clear()
        assert headers['N1'] != headers['N2'] and headers['D1'] != headers['D2']
        yield {**s, 'sessions': headers}
    finally:
        for header in headers.values():
            client.post('/api/auth/staff/logout', headers=header)
        with base.SessionLocal() as db:
            jobs = select(ReportExportJob.id).where(ReportExportJob.task_id == s['task'])
            db.execute(delete(OperationAuditLog).where(OperationAuditLog.target_type == 'export_job',
                                                       OperationAuditLog.target_id.in_(jobs)))
            db.commit()


def race(*operations):
    start = Barrier(len(operations), timeout=8)
    def run(operation):
        start.wait()
        return operation()
    with ThreadPoolExecutor(max_workers=len(operations)) as pool:
        futures = [pool.submit(run, operation) for operation in operations]
        return [future.result(timeout=15) for future in futures]


def plan(s):
    return data(s['client'].post(f"/api/tasks/{s['task']}/intervention-plans", headers=s['sessions']['N1'],
                                 json={'problems': [{'description': '合成并发问题'}]}))


def signed(s):
    report = s['report']
    return data(s['client'].post(f"/api/report-versions/{report['id']}/decision/sign", headers=s['sessions']['D1'],
                                 json={'expected_hash': report['content_hash'], 'confirmed': True, 'note': '合成并发签署'}))


def audit_count(db, kind, identifier, operation, state=None):
    query = select(func.count()).select_from(OperationAuditLog).where(
        OperationAuditLog.target_type == kind, OperationAuditLog.target_id == identifier,
        OperationAuditLog.operation_type == operation)
    if state:
        query = query.where(OperationAuditLog.after_data.contains({'state': state}))
    return db.scalar(query)


@pytest.mark.parametrize('same', [True, False])
def test_plan_create_is_unique(concurrent_context, same):
    s = concurrent_context; client, h = s['client'], s['sessions']
    route = f"/api/tasks/{s['task']}/intervention-plans"
    bodies = [{'problems': [{'description': text}]} for text in ('并发甲', '并发甲' if same else '并发乙')]
    responses = race(*(lambda i=i: client.post(route, headers=h[f'N{i+1}'], json=bodies[i]) for i in range(2)))
    assert sorted(r.status_code for r in responses) == ([200, 200] if same else [200, 409])
    winner = data(next(r for r in responses if r.status_code == 200))
    with base.SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(InterventionPlanVersion).where(
            InterventionPlanVersion.task_id == s['task'])) == 1
        assert audit_count(db, 'intervention_plan', winner['id'], 'create') == 1


def test_plan_edit_rejects_lost_update(concurrent_context):
    s = concurrent_context; row = plan(s); client, h = s['client'], s['sessions']
    bodies = [{'expected_version_no': row['lock_version'], 'problems': [{'description': text}]} for text in ('改为甲', '改为乙')]
    responses = race(*(lambda i=i: client.put(f"/api/intervention-plans/{row['id']}", headers=h[f'N{i+1}'], json=bodies[i])
                       for i in range(2)))
    assert sorted(r.status_code for r in responses) == [200, 409]
    winner = data(next(r for r in responses if r.status_code == 200))
    saved = data(client.get(f"/api/intervention-plans/{row['id']}", headers=h['N1']))
    assert saved['problems'] == winner['problems'] and saved['lock_version'] == 2
    with base.SessionLocal() as db:
        assert audit_count(db, 'intervention_plan', row['id'], 'edit') == 1


def test_plan_contrary_decisions_serialize(concurrent_context):
    s = concurrent_context; row = plan(s); client, h = s['client'], s['sessions']
    route = f"/api/intervention-plans/{row['id']}"
    pending = data(client.post(route + '/submit', headers=h['N1'], json={'expected_version_no': row['lock_version']}))
    responses = race(*(lambda i=i, action=action: client.post(route + '/decision/' + action, headers=h[f'D{i+1}'],
        json={'expected_version_no': pending['lock_version'], 'note': '合成相反决定-' + action})
        for i, action in enumerate(('confirm', 'return'))))
    assert sorted(r.status_code for r in responses) == [200, 409]
    saved = data(client.get(route, headers=h['N1']))
    assert saved['lock_version'] == 3 and len(saved['decisions']) == 1
    assert saved['state'] == data(next(r for r in responses if r.status_code == 200))['state']


@pytest.mark.parametrize('same', [True, False])
def test_plan_revision_is_unique(concurrent_context, same):
    s = concurrent_context; row = plan(s); client, h = s['client'], s['sessions']
    route = f"/api/intervention-plans/{row['id']}"
    pending = data(client.post(route + '/submit', headers=h['N1'], json={'expected_version_no': row['lock_version']}))
    data(client.post(route + '/decision/confirm', headers=h['D1'], json={
        'expected_version_no': pending['lock_version'], 'note': '合成确认'}))
    reasons = ('补充甲', '补充甲' if same else '补充乙')
    responses = race(*(lambda i=i: client.post(route + '/revisions', headers=h[f'N{i+1}'],
        json={'revision_reason': reasons[i]}) for i in range(2)))
    assert sorted(r.status_code for r in responses) == ([200, 200] if same else [200, 409])
    history = data(client.get(route + '/revisions', headers=h['N1']))
    assert [r['version_no'] for r in history] == [2, 1]
    assert history[1]['state'] == 'confirmed'
    assert history[0]['previous_version_id'] == row['id']


def test_report_contrary_decisions_serialize(concurrent_context):
    s = concurrent_context; client, h = s['client'], s['sessions']; report = s['report']
    route = f"/api/report-versions/{report['id']}"
    responses = race(*(lambda i=i, action=action: client.post(route + '/decision/' + action, headers=h[f'D{i+1}'],
        json={'expected_hash': report['content_hash'], 'confirmed': True, 'note': '合成-' + action})
        for i, action in enumerate(('sign', 'return'))))
    assert sorted(r.status_code for r in responses) == [200, 409]
    saved = data(client.get(route, headers=h['N1']))
    assert saved['content_hash'] == report['content_hash']
    assert saved['state'] == data(next(r for r in responses if r.status_code == 200))['state']


@pytest.mark.parametrize('same', [True, False])
def test_reassessment_request_creates_one_child(concurrent_context, same):
    s = concurrent_context; client, h = s['client'], s['sessions']
    minimum = data(client.get(f"/api/reassessments/options?source_task_id={s['task']}", headers=h['N1']))['scheduled_date_min']
    dates = (minimum, minimum if same else (date.fromisoformat(minimum) + timedelta(days=1)).isoformat())
    bodies = [{'source_task_id': s['task'], 'scheduled_date': day, 'tool_codes': ['cga_b13'], 'request_key': 'same-key'}
              for day in dates]
    responses = race(*(lambda i=i: client.post('/api/reassessments', headers=h[f'N{i+1}'], json=bodies[i]) for i in range(2)))
    assert sorted(r.status_code for r in responses) == ([200, 200] if same else [200, 409])
    with base.SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(ReassessmentBatch).where(ReassessmentBatch.task_id == s['task'])) == 1
        assert db.scalar(select(func.count()).select_from(CareTask).where(CareTask.parent_task_id == s['task'])) == 1


def test_reassessment_cancel_and_collection_are_exclusive(concurrent_context):
    s = concurrent_context; client, h = s['client'], s['sessions']
    minimum = data(client.get(f"/api/reassessments/options?source_task_id={s['task']}", headers=h['N1']))['scheduled_date_min']
    batch = data(client.post('/api/reassessments', headers=h['N1'], json={
        'source_task_id': s['task'], 'scheduled_date': minimum, 'tool_codes': ['cga_b13'], 'request_key': 'cancel-v-collect'}))
    child = batch['collection_task_id']
    tool = data(client.get(f'/api/tasks/{child}/standard-tools', headers=h['N1']))[0]
    responses = race(
        lambda: client.post(f"/api/reassessments/{batch['id']}/cancel", headers=h['N1']),
        lambda: client.post(f"/api/tasks/{child}/standard-tools/{tool['instance_id']}", headers=h['N2'], json={
            'expected_version_hash': tool['version_hash'], 'expected_submission_id': None,
            'answers': {f'q{i}': 's0' for i in range(1, 9)}}))
    assert sorted(r.status_code for r in responses) == [200, 409]
    saved = data(client.get(f"/api/reassessments/{batch['id']}", headers=h['N1']))
    assert saved['state'] == ('cancelled' if responses[0].status_code == 200 else 'completed')
    with base.SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(AssessmentSubmission).where(
            AssessmentSubmission.assessment_instance_id == tool['instance_id'])) == (0 if saved['state'] == 'cancelled' else 1)


def test_reassessment_creation_and_source_collection_use_same_lock_order(concurrent_context, monkeypatch):
    s = concurrent_context; client, h = s['client'], s['sessions']
    minimum = data(client.get(f"/api/reassessments/options?source_task_id={s['task']}", headers=h['N1']))['scheduled_date_min']
    tool = data(client.get(f"/api/tasks/{s['task']}/standard-tools", headers=h['N1']))[0]
    parent_locked, encounter_locked = Event(), Event()
    followup = reassessment_service.followup_task
    encounter_lock = questionnaire_service._lock_patient_encounter

    def followup_gate(db, *args, **kwargs):
        db.info['bc_reassessment'] = True
        task = followup(db, *args, **kwargs)
        parent_locked.set()
        # 旧顺序允许采集先持有就诊锁，制造实际循环等待；修复后采集在同一就诊锁前排队。
        # 不要求这个事件一定发生：正确实现会在建批提交后才能获取就诊锁。
        encounter_locked.wait(1)
        return task

    def encounter_gate(db, identifier):
        encounter_lock(db, identifier)
        if not db.info.get('bc_reassessment'):
            encounter_locked.set()

    monkeypatch.setattr(reassessment_service, 'followup_task', followup_gate)
    monkeypatch.setattr(questionnaire_service, '_lock_patient_encounter', encounter_gate)
    with ThreadPoolExecutor(max_workers=2) as pool:
        created = pool.submit(client.post, '/api/reassessments', headers=h['N1'], json={
            'source_task_id': s['task'], 'scheduled_date': minimum, 'tool_codes': ['cga_b13'], 'request_key': 'lock-order'})
        assert parent_locked.wait(6)
        collected = pool.submit(client.post, f"/api/tasks/{s['task']}/standard-tools/{tool['instance_id']}", headers=h['N2'], json={
            'expected_version_hash': tool['version_hash'], 'expected_submission_id': tool['latest_submission_id'],
            'answers': {f'q{i}': 's0' for i in range(1, 9)}, 'clinical_note': '合成并发原任务追加'})
        batch = data(created.result(timeout=12))
        updated = data(collected.result(timeout=12))
    assert batch['tools'][0]['previous_result']['submission_id'] == tool['latest_submission_id']
    assert updated['latest_submission_id'] != tool['latest_submission_id'] and updated['total_score'] == 0


def test_workflow_lock_preserves_followup_scope_without_reopening_collection(concurrent_context):
    s = concurrent_context; client, h = s['client'], s['sessions']
    with base.SessionLocal() as db:
        task = db.get(CareTask, s['task'])
        db.get(PatientEncounter, task.encounter_id).encounter_status = '已出院'
        db.commit()
    # 本轮只统一锁顺序，不把传统问卷的就诊状态限制扩散到既有职工干预计划管理。
    created = plan(s)
    assert created['state'] == 'draft'
    tool = data(client.get(f"/api/tasks/{s['task']}/standard-tools", headers=h['N1']))[0]
    assert client.post(f"/api/tasks/{s['task']}/standard-tools/{tool['instance_id']}", headers=h['N1'], json={
        'expected_version_hash': tool['version_hash'], 'expected_submission_id': tool['latest_submission_id'],
        'answers': {f'q{i}': 's0' for i in range(1, 9)}}).status_code == 401


def test_export_overlapping_requests_render_once(concurrent_context, monkeypatch):
    s = concurrent_context; client, h = s['client'], s['sessions']; report = signed(s)
    started, release = Event(), Event(); render = report_archive_service.make_report_pdf
    calls = []
    def gated(version):
        calls.append(version.id); started.set()
        assert release.wait(10), '主测试未释放受控PDF渲染'
        return render(version)
    monkeypatch.setattr(report_archive_service, 'make_report_pdf', gated)
    route = f"/api/report-versions/{report['id']}/exports"
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(client.post, route, headers=h['N1'], json={})
        try:
            assert started.wait(8), '首个请求未进入PDF渲染'
            # 生成进行中，另一会话应快速返回同一任务，而不是重复生成或无限等待。
            pending = data(pool.submit(client.post, route, headers=h['N2'], json={}).result(timeout=5))
            assert pending['state'] in {'pending', 'running'} and not pending['capabilities']['can_download']
            assert client.get(f"/api/export-jobs/{pending['id']}", headers=s['h']['O']).status_code == 403
        finally:
            release.set()
        done = data(first.result(timeout=12))
    assert calls == [str(report['id'])] or calls == [report['id']]
    assert done['id'] == pending['id'] and done['state'] == 'succeeded' and done['attempt_count'] == 1
    with base.SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(ReportExportJob).where(ReportExportJob.task_id == s['task'])) == 1
        assert db.scalar(select(func.count()).select_from(ProtectedFile).where(ProtectedFile.task_id == s['task'])) == 1
        assert audit_count(db, 'export_job', done['id'], 'export', 'succeeded') == 1
    pdf = client.get(f"/api/export-jobs/{done['id']}/download", headers=h['N2'])
    assert pdf.status_code == 200
    assert '合成并发签署' in ''.join(page.extract_text() for page in PdfReader(BytesIO(pdf.content)).pages)


def test_export_concurrent_retries_claim_one_attempt(concurrent_context, monkeypatch):
    s = concurrent_context; client, h = s['client'], s['sessions']; report = signed(s)
    render = report_archive_service.make_report_pdf
    def unavailable(_):
        raise RuntimeError('合成受控渲染故障')
    monkeypatch.setattr(report_archive_service, 'make_report_pdf', unavailable)
    failed = data(client.post(f"/api/report-versions/{report['id']}/exports", headers=h['N1'], json={}))
    assert failed['state'] == 'failed'
    monkeypatch.setattr(report_archive_service, 'make_report_pdf', render)
    route = f"/api/export-jobs/{failed['id']}"
    responses = race(*(lambda i=i: client.post(route + '/retry', headers=h[f'N{i+1}']) for i in range(2)))
    assert sorted(r.status_code for r in responses) == [200, 409]
    done = data(client.get(route, headers=h['N1']))
    assert done['state'] == 'succeeded' and done['attempt_count'] == 2
    with base.SessionLocal() as db:
        assert audit_count(db, 'export_job', done['id'], 'retry') == 1
        assert audit_count(db, 'export_job', done['id'], 'export', 'succeeded') == 1
