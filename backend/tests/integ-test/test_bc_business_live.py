"""B/C 业务使用真实 PG、Redis、职工 Cookie 及服务端 PDF 的联合回归。"""
import json
import os
import socket
import subprocess
from datetime import date
from io import BytesIO
from pathlib import Path
from threading import Thread
from time import monotonic, sleep

import pytest
import uvicorn
from pypdf import PdfReader
from sqlalchemy import delete, select

from test_scale_release_live import release_context
from test_b16_collection_live import setup_b16
from test_collection_path_live import data
from app.configs.app_config import get_app_config
from app.models import (base, AssessmentInstance, AssessmentReportRevision, CareTask, InterventionPlanVersion,
                        OperationAuditLog, Patient, ProtectedFile, ReassessmentBatch, ReportExportJob)

pytestmark = pytest.mark.skipif(os.getenv('TEST_WEEK2_LIVE_SERVICES') != '1', reason='需隔离 PG/Redis')


@pytest.fixture
def bc_context(release_context, monkeypatch, tmp_path):
    client, prefix, accounts, headers = release_context
    monkeypatch.setattr(get_app_config().files, 'root_dir', str(tmp_path))
    task, path, _, _, _, pid, _ = setup_b16(release_context, ('b13',))
    with base.SessionLocal() as db:
        db.get(Patient, pid).patient_name = 'B/C业务合成验证'
        db.commit()
    tool = data(client.get(path + '/standard-tools', headers=headers['N']))[0]
    baseline = data(client.post(path + f"/standard-tools/{tool['instance_id']}", headers=headers['N'], json={
        'expected_version_hash': tool['version_hash'], 'expected_submission_id': None,
        'answers': {f'q{i}': 's0' for i in range(1, 9)}}))
    assert baseline['total_score'] == 0
    report = data(client.post('/api/report-versions/task/' + task, headers=headers['N'], json={
        'limitations': '合成端到端验证，非临床报告'}))
    data(client.post(f"/api/report-versions/{report['id']}/submit", headers=headers['N'], json={
        'reviewer_id': accounts['D'], 'expected_hash': report['content_hash']}))
    state = dict(client=client, prefix=prefix, accounts=accounts, h=headers, task=int(task), pid=pid,
                 baseline=baseline, report=report, root=tmp_path)
    try:
        yield state
    finally:
        # 仅清理本次 fixture 创建的患者任务；先清外键引用，再由 release_context 清理根任务和账号。
        with base.SessionLocal() as db:
            task_ids = list(db.scalars(select(CareTask.id).where(CareTask.patient_id == pid)))
            db.execute(delete(ReportExportJob).where(ReportExportJob.task_id.in_(task_ids)))
            files = list(db.scalars(select(ProtectedFile).where(ProtectedFile.task_id.in_(task_ids))))
            for file in files:
                target = (tmp_path / file.storage_key).resolve()
                assert target.is_relative_to(tmp_path.resolve())
                target.unlink(missing_ok=True)
            db.execute(delete(ProtectedFile).where(ProtectedFile.task_id.in_(task_ids)))
            db.execute(delete(ReassessmentBatch).where(ReassessmentBatch.task_id.in_(task_ids)))
            versions = list(db.scalars(select(InterventionPlanVersion.id).where(
                InterventionPlanVersion.task_id.in_(task_ids)).order_by(InterventionPlanVersion.version_no.desc())))
            for version in versions:
                db.execute(delete(InterventionPlanVersion).where(InterventionPlanVersion.id == version))
            db.execute(delete(OperationAuditLog).where(OperationAuditLog.operator_id.in_(accounts.values())))
            children = [value for value in task_ids if value != int(task)]
            if children:
                db.execute(delete(AssessmentReportRevision).where(AssessmentReportRevision.task_id.in_(children)))
                db.execute(delete(AssessmentInstance).where(AssessmentInstance.task_id.in_(children)))
                db.execute(delete(CareTask).where(CareTask.id.in_(children)))
            db.commit()


def fresh_report(s):
    client, h, old = s['client'], s['h'], s['report']
    data(client.post(f"/api/report-versions/{old['id']}/decision/return", headers=h['D'], json={
        'expected_hash': old['content_hash'], 'note': '合成：纳入已确认干预计划'}))
    report = data(client.post(f"/api/report-versions/task/{s['task']}", headers=h['N'], json={
        'expected_previous_id': old['id'], 'revision_reason': '合成：冻结业务来源', 'limitations': '合成工程验证'}))
    data(client.post(f"/api/report-versions/{report['id']}/submit", headers=h['N'], json={
        'reviewer_id': s['accounts']['D'], 'expected_hash': report['content_hash']}))
    return report


def test_real_cookie_plan_reassessment_archive(bc_context, monkeypatch):
    s = bc_context; client, h, task = s['client'], s['h'], s['task']
    assert client.get('/api/report-archives').status_code == 401
    assert client.get('/api/report-archives', headers=h['C']).status_code == 403
    plan = data(client.post(f'/api/tasks/{task}/intervention-plans', headers=h['N'], json={
        'problems': [{'description': '合成问题'}], 'goals': [{'description': '合成目标', 'problem_index': 0}],
        'measures': [{'description': '合成措施', 'responsible_role': '责任护士', 'problem_index': 0}]}))
    route = f"/api/intervention-plans/{plan['id']}"
    submitted = data(client.post(route + '/submit', headers=h['N'], json={'expected_version_no': plan['lock_version']}))
    assert client.post(route + '/decision/confirm', headers=h['N'], json={
        'expected_version_no': submitted['lock_version'], 'note': '越权'}).status_code == 403
    returned = data(client.post(route + '/decision/return', headers=h['D'], json={
        'expected_version_no': submitted['lock_version'], 'note': '合成补充'}))
    assert client.put(route, headers=h['N'], json={
        'problems': [{'description': '过期修改'}], 'expected_version_no': plan['lock_version']}).status_code == 409
    submitted = data(client.post(route + '/submit', headers=h['N'], json={'expected_version_no': returned['lock_version']}))
    confirmed = data(client.post(route + '/decision/confirm', headers=h['D'], json={
        'expected_version_no': submitted['lock_version'], 'note': '合成确认'}))
    assert confirmed['confirmed_by']['staff_name'].endswith('D')
    revised = data(client.post(route + '/revisions', headers=h['N'], json={'revision_reason': '合成修订'}))
    assert revised['previous_version_id'] == plan['id']
    request = {'source_task_id': task, 'source_plan_version_id': plan['id'], 'scheduled_date': date.today().isoformat(),
               'tool_codes': ['cga_b13'], 'request_key': 'live-bc'}
    batch = data(client.post('/api/reassessments', headers=h['N'], json=request))
    assert batch['collection_task_id'] != task and batch['tools'][0]['previous_result']['result']['total_score'] == 0
    child = batch['collection_task_id']
    tool = data(client.get(f'/api/tasks/{child}/standard-tools', headers=h['N']))[0]
    collected = data(client.post(f"/api/tasks/{child}/standard-tools/{tool['instance_id']}", headers=h['N'], json={
        'expected_version_hash': tool['version_hash'], 'expected_submission_id': None,
        'answers': {f'q{i}': 's0' for i in range(1, 9)}}))
    assert collected['total_score'] == 0
    compare = data(client.get(f"/api/reassessments/{batch['id']}/comparison", headers=h['N']))['items'][0]
    assert compare['score_change'] == 0 and compare['version_diff'] is None
    assert compare['previous']['submission_id'] != compare['current']['submission_id']
    assert data(client.get(f'/api/tasks/{task}/standard-tools', headers=h['N']))[0]['latest_submission_id'] == s['baseline']['latest_submission_id']
    assert client.get(f"/api/reassessments/{batch['id']}", headers=h['O']).status_code == 403
    report = fresh_report(s)
    assert report['report']['intervention_plan']['version_no'] == 1
    signed = data(client.post(f"/api/report-versions/{report['id']}/decision/sign", headers=h['D'], json={
        'expected_hash': report['content_hash'], 'confirmed': True, 'note': '合成系统内签署'}))
    font = get_app_config().files.report_pdf_font
    monkeypatch.setattr(get_app_config().files, 'report_pdf_font', str(s['root'] / 'missing.ttf'))
    failed = data(client.post(f"/api/report-versions/{report['id']}/exports", headers=h['N'], json={}))
    assert failed['state'] == 'failed'
    monkeypatch.setattr(get_app_config().files, 'report_pdf_font', font)
    done = data(client.post(f"/api/export-jobs/{failed['id']}/retry", headers=h['N']))
    assert done['state'] == 'succeeded' and done['attempt_count'] == 2
    download = f"/api/export-jobs/{done['id']}/download"
    assert client.get(download, headers=h['O']).status_code == 403
    pdf = client.get(download, headers=h['N'])
    assert pdf.status_code == 200
    text = ''.join(p.extract_text() for p in PdfReader(BytesIO(pdf.content)).pages)
    assert '合成问题' in text and '合成系统内签署' in text and '总分 0' in text
    assert data(client.get('/api/report-archives', headers=h['O'])) == []
    assert data(client.get('/api/report-archives', headers=h['N']))[0]['signed_revision_id'] == report['id']
    assert data(client.get(f"/api/report-versions/{report['id']}", headers=h['N'])) == signed
    assert data(client.get(f"/api/export-jobs/{done['id']}/activity", headers=h['N']))['items'][0]['operation'] == 'download'
    assert client.get(route + '/activity', headers=h['O']).status_code == 403
    actions = data(client.get(route + '/activity', headers=h['D']))['items']
    assert {'return', 'confirm', 'submit'} <= {row['operation'] for row in actions}


def test_browser_bc_multidevice(bc_context, tmp_path):
    if os.getenv('TEST_BC_BROWSER') != '1':
        pytest.skip('显式启动 API 模式前端 3000，并启用 TEST_BC_BROWSER')
    s = bc_context
    server = uvicorn.Server(uvicorn.Config(s['client'].app, host='127.0.0.1', port=8317,
                                         lifespan='off', log_level='warning'))
    with socket.socket() as bound:
        bound.bind(('127.0.0.1', 8317))
        thread = Thread(target=server.run, kwargs={'sockets': [bound]}, daemon=True)
        thread.start()
        try:
            deadline = monotonic() + 8
            while not server.started and thread.is_alive() and monotonic() < deadline:
                sleep(.05)
            assert server.started
            result_path = Path(os.environ.get('BROWSER_OUTPUT', str(tmp_path)))
            result_path.mkdir(parents=True, exist_ok=True)
            subprocess.run(['node', 'tests/browser/bc-business-live.mjs'],
                cwd=Path(__file__).resolve().parents[3] / 'frontend', check=True, timeout=300,
                env={**os.environ, 'BC_FIXTURE': json.dumps({
                    'task': s['task'], 'prefix': s['prefix'], 'doctor': s['accounts']['D'],
                    'report': s['report'], 'today': date.today().isoformat(), 'output': str(result_path),
                }, ensure_ascii=False)})
            result = json.loads((result_path / 'results.json').read_text(encoding='utf8'))
            assert result['errors'] == [] and len(result['layouts']) >= 36
            pdf_text = ''.join(p.extract_text() for p in PdfReader(result_path / 'signed.pdf').pages)
            assert '合成浏览器问题' in pdf_text and '合成浏览器签署' in pdf_text
        finally:
            server.should_exit = True
            thread.join(timeout=8)
            assert not thread.is_alive(), '本次后端未退出'
