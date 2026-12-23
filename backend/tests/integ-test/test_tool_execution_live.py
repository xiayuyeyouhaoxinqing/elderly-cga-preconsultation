"""执行契约使用真实PG/Redis验证权限、空值、追加记录与历史回放。"""
import os
import json
from pathlib import Path
from datetime import UTC, datetime
import pytest
from sqlalchemy import select
from test_scale_release_live import release_context, command
from test_standard_tools_live import setup_tool, SAMPLES
from app.models import base, Patient, PatientEncounter, AssessmentInstance, AssessmentSubmission
from app.configs.app_config import get_app_config
from app.services.patient_service import create_patient_session

pytestmark = pytest.mark.skipif(os.getenv('TEST_WEEK2_LIVE_SERVICES') != '1', reason='需隔离PG/Redis')

@pytest.mark.parametrize('code', list(SAMPLES))
def test_live_execution_result_source_and_history(release_context, code):
    client, _, _, headers = release_context
    task, path, tool, draft, pid, eid = setup_tool(release_context, code)
    result_path = f"/api/tasks/{task}/tool-results/{tool['instance_id']}"
    for suffix, status in [('N', 200), ('C', 403), ('O', 403)]:
        assert client.get(result_path, headers=headers[suffix]).status_code == status
    assert client.get(result_path).status_code == 401
    token = create_patient_session(patient_id=pid, encounter_id=eid)
    cookie = {'Cookie': f'{get_app_config().security.patient_session_cookie}={token}'}
    try:
        assert client.get(result_path, headers=cookie).status_code == 401
    finally:
        client.post('/api/patients/logout', headers=cookie)
    empty = client.get(result_path, headers=headers['N']).json()['data']
    assert empty['result_kind'] == 'not_collected' and empty['total_score'] is None
    assert empty['disposition'] is None and empty['standard_tool_code'] == 'cga_' + code
    args = dict(expected_version_hash=tool['version_hash'], expected_submission_id=None, answers=SAMPLES[code][0])
    assert client.post(f"{path}/{tool['instance_id']}", json=args, headers=headers['N']).status_code == 200
    old = client.get(result_path, headers=headers['N']).json()['data']
    assert old['raw_values'] == SAMPLES[code][0]
    assert old['total_score'] == SAMPLES[code][1] and SAMPLES[code][2] in old['result_summary']
    assert old['version_hash'] == draft['content_hash'] and old['source'] == draft['source']
    assert old['calculator_id'] == f'wst888_2026_{code}_v1'
    assert old['submission_type'] == 'nurse_independent'
    assert old['operator_snapshot']['staff_no'] and old['latest_review'] is None
    assert all(a['value_source'] == 'nurse' and a['answer_id'] > 0 for a in old['answers'])
    expected_kind = {'b12': 'manual_judgment_pending', 'b13': 'requires_clinical_review', 'b19': 'requires_clinical_review'}
    assert old['result_kind'] == expected_kind.get(code, 'score' if SAMPLES[code][1] is not None else 'qualitative')
    args.update(expected_submission_id=old['submission_id'], clinical_note='合成追加临床说明，不签署报告')
    assert client.post(f"{path}/{tool['instance_id']}", json=args, headers=headers['N']).status_code == 200
    new = client.get(result_path, headers=headers['N']).json()['data']
    assert new['submission_id'] != old['submission_id'] and new['clinical_note'] == args['clinical_note']
    assert client.get(result_path, params={'submission_id': old['submission_id']}, headers=headers['N']).json()['data'] == old
    assert client.get(result_path, params={'submission_id': 999999999}, headers=headers['N']).status_code == 404
    assert client.get(f'/api/tasks/{task}/tool-results/999999999', headers=headers['N']).status_code == 404
    assert client.get(f'/api/tasks/{task}/tool-results', headers=headers['N']).json()['data'] == [new]


def test_live_catalog_auth_and_legacy_alias_draft_zero(release_context, monkeypatch):
    from app.celery_app.tasks import nursing_plan_worker
    monkeypatch.setattr(nursing_plan_worker, 'delay', lambda *_: None)
    client, prefix, _, headers = release_context
    contract = '/api/standard-tools/execution-contract'
    assert client.get(contract).status_code == 401
    for suffix in headers:
        res = client.get(contract, headers=headers[suffix])
        assert res.status_code == 200 and len(res.json()['data']['tools']) == 21
    payload = json.loads((Path(__file__).resolve().parents[3] / 'frontend/public/scale-templates/wst888/b01.json').read_text(encoding='utf8'))
    payload['scale_code'] = prefix
    draft = client.post('/api/scale-releases', json=payload, headers=headers['C']).json()['data']
    route = f"/api/scale-releases/{draft['id']}"
    pending = client.post(route + '/submit', json=command(draft), headers=headers['C']).json()['data']
    assert client.post(route + '/publish', json=command(pending, clinical_source_confirmed=True), headers=headers['D']).status_code == 200
    with base.SessionLocal() as db:
        patient = Patient(patient_no=prefix, patient_name='合成v1零分回放'); db.add(patient); db.flush()
        enc = PatientEncounter(encounter_no=prefix, patient_id=patient.id, admission_time=datetime.now(UTC), encounter_status='在院')
        db.add(enc); db.flush(); pid, eid = patient.id, enc.id; db.commit()
    task = client.post('/api/tasks', headers=headers['N'], json=dict(patient_id=pid, encounter_id=eid,
        scale_ids=[draft['scale_id']], collection_mode='traditional_form')).json()['data']['task_id']
    token = create_patient_session(patient_id=pid, encounter_id=eid)
    cookie = {'Cookie': f'{get_app_config().security.patient_session_cookie}={token}'}
    try:
        qpath = f'/api/tasks/{task}/questionnaire'
        questionnaire = client.get(qpath, headers=cookie).json()['data']
        answers = {str(q['id']): next(o['option_code'] for o in q['options'] if o['clinical_score'] == 0) for q in questionnaire['questions']}
        for suffix, kind in [('/draft', 'draft'), ('/submit', 'score')]:
            saved = (client.put if suffix == '/draft' else client.post)(qpath + suffix, json={'task_id': str(task), 'answers': answers}, headers=cookie)
            assert saved.status_code == 200, saved.text
            data = client.get(f'/api/tasks/{task}/tool-results', headers=headers['N']).json()['data'][0]
            assert data['standard_tool_code'] == 'cga_b01' and data['result_kind'] == kind
            if kind == 'score': assert data['total_score'] == 0
            assert data['calculator_id'] is None and data['operator_snapshot'] is None
            assert data['submitter_type'] == 'patient' and data['version_hash'] == draft['content_hash']
    finally:
        client.post('/api/patients/logout', headers=cookie)


def test_live_untriggered_cross_instance_and_unverified_review(release_context):
    from app.models import AssessmentReview
    client, prefix, accounts, headers = release_context
    task, path, tool, draft, pid, eid = setup_tool(release_context, 'b18')
    values = dict.fromkeys(['low_bmi', 'weight_loss', 'reduced_intake', 'severe_disease'], False)
    assert client.post(f"{path}/{tool['instance_id']}", headers=headers['N'], json=dict(
        expected_version_hash=tool['version_hash'], expected_submission_id=None, answers=values)).status_code == 200
    route = f"/api/tasks/{task}/tool-results/{tool['instance_id']}"
    original = client.get(route, headers=headers['N']).json()['data']
    assert original['result_kind'] == 'not_triggered' and original['total_score'] is None
    with base.SessionLocal() as db:
        original_instance = db.get(AssessmentInstance, tool['instance_id'])
        other = AssessmentInstance(instance_no=prefix+'OTHER', task_id=int(task), patient_id=pid, encounter_id=eid,
            scale_id=draft['scale_id'], scale_version_id=original_instance.scale_version_id,
            assessment_scene='合成验证', instance_status='not_started', patient_name_snapshot='合成对象', form_snapshot={})
        db.add(other); db.flush(); other_id = other.id
        final = AssessmentSubmission(submission_no=prefix+'FINAL', assessment_instance_id=tool['instance_id'],
            submission_type='final_confirmed', submitter_type='nurse', submitter_id=accounts['N'], submission_status='confirmed')
        db.add(final); db.flush(); final_id = final.id
        db.add(AssessmentReview(review_no=prefix+'REVIEW', assessment_instance_id=tool['instance_id'],
            final_submission_id=final.id, reviewer_id=accounts['N'], review_status='confirmed', reviewed_at=datetime.now(UTC)))
        db.commit()
    assert client.get(f'/api/tasks/{task}/tool-results/{other_id}', params={'submission_id': original['submission_id']}, headers=headers['N']).status_code == 404
    current = client.get(route, headers=headers['N']).json()['data']
    assert current['submission_id'] == original['submission_id']
    assert current['latest_review']['applies_to_selected_submission'] is False
    final = client.get(route, params={'submission_id': final_id}, headers=headers['N']).json()['data']
    assert final['result_kind'] == 'unverified_computation' and final['total_score'] is None
    assert final['latest_review']['applies_to_selected_submission'] is True
