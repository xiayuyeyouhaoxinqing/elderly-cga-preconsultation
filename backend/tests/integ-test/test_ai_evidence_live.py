"""合成AI候选，真实PG/Redis/Cookie及正式固定计分入口；不调用模型。"""
import os
from datetime import UTC, datetime
from uuid import uuid4

import pytest
from sqlalchemy import delete, func, select

from test_scale_release_live import release_context
from test_b16_collection_live import setup_b16, answers_for
from test_collection_path_live import data
from app.models import (base, AssessmentAnswer, AssessmentInstance, AssessmentQuestion, AssessmentOption,
                        AssessmentScale, AssessmentSubmission, InteractionEvent, InteractionMessage,
                        InteractionSession, CareTask)
from app.services import outpatient_ai_service as ai, questionnaire_service as qs

pytestmark = pytest.mark.skipif(os.getenv('TEST_WEEK2_LIVE_SERVICES') != '1', reason='需隔离PG/Redis')


@pytest.fixture
def evidence(release_context):
    client, prefix, accounts, h = release_context
    task, path, _, drafts, templates, pid, eid = setup_b16(release_context, ('b13', 'b16'))
    tools = {r['tool']: r for r in data(client.get(path + '/standard-tools', headers=h['N']))}
    sessions = []

    def candidate(code='b13'):
        with base.SessionLocal() as db:
            instance = db.get(AssessmentInstance, tools[code]['instance_id'])
            session = InteractionSession(session_no='OA-' + uuid4().hex, task_id=int(task), patient_id=pid, encounter_id=eid,
                participant_type='patient', interaction_type=ai.SESSION_TYPE, channel_type='text',
                session_status='active', started_at=datetime.now(UTC))
            db.add(session); db.flush(); sessions.append(session.id)
            scale = db.get(AssessmentScale, instance.scale_id)
            setup = InteractionEvent(interaction_session_id=session.id, event_type=ai.SETUP_TYPE,
                event_payload={'versions': {scale.scale_code: instance.scale_version_id}}, handled_status='completed')
            message = InteractionMessage(interaction_session_id=session.id, message_no='MSG-' + uuid4().hex,
                turn_no=1, role_type='患者', message_type='text', content_text='合成患者原话，仅工程验证', occurred_at=datetime.now(UTC))
            submission = AssessmentSubmission(submission_no='AI-' + uuid4().hex, assessment_instance_id=instance.id,
                interaction_session_id=session.id, submission_type='ai_extraction', submitter_type='ai',
                submission_status='in_progress', total_question_count=1, answered_question_count=1)
            db.add_all([setup, message, submission]); db.flush()
            values = {f'q{i}': 's0' for i in range(1, 9)} if code == 'b13' else answers_for(templates[code])
            question_code = next(iter(values))
            question = db.scalar(select(AssessmentQuestion).where(AssessmentQuestion.scale_version_id == instance.scale_version_id,
                                                                AssessmentQuestion.question_code == question_code))
            options = list(db.scalars(select(AssessmentOption).where(AssessmentOption.question_id == question.id)))
            option_map = {o.option_code: o for o in options}
            parsed = qs._parse_value(question, values[question_code], option_map)
            answer = qs._upsert_answer(db, submission=submission, question=question, parsed=parsed,
                                      option_map=option_map, actor='synthetic-ai', value_source='ai')
            answer.source_message_ids = [message.message_no]; answer.extraction_confidence = .7
            db.commit()
            visible=data(client.get(path+'/outpatient-ai',headers=h['N']))['tools']
            field=next((c for t in visible for c in t['candidates'] if c['candidate_id']==answer.id),{})
            return dict(answer=answer.id, review_hash=field.get('review_hash'), question=question_code, setup=setup.id, message=message.id, session=session.id, values=values, tool=tools[code])
    try:
        yield dict(client=client, h=h, accounts=accounts, task=task, path=path, tools=tools, candidate=candidate)
    finally:
        with base.SessionLocal() as db:
            db.execute(delete(AssessmentSubmission).where(AssessmentSubmission.interaction_session_id.in_(sessions)))
            db.execute(delete(InteractionSession).where(InteractionSession.id.in_(sessions)))
            db.commit()


def collect(s, row, **changes):
    return s['client'].post(f"{s['path']}/standard-tools/{row['tool']['instance_id']}", headers=s['h']['N'], json={
        'expected_version_hash': row['tool']['version_hash'], 'expected_submission_id': None,
        'answers': row['values'], 'ai_candidate_ids': {row['question']: row['answer']},
        'ai_candidate_hashes': {row['question']:row['review_hash']} if row.get('review_hash') and changes.get('ai_candidate_ids')!={} else {}, **changes})


def test_reviewed_candidate_zero_score_and_frozen_source(evidence):
    s = evidence; row = s['candidate']()
    visible = data(s['client'].get(s['path'] + '/outpatient-ai', headers=s['h']['N']))['tools']
    assert visible[0]['candidates'][0]['candidate_id'] == row['answer']
    saved = data(collect(s, row))
    assert saved['total_score'] == 0
    with base.SessionLocal() as db:
        submission = db.get(AssessmentSubmission, saved['latest_submission_id'])
        assert submission.submitter_id == s['accounts']['N'] and submission.submission_type == 'nurse_independent'
        source = db.get(AssessmentAnswer, row['answer'])
        confirmed = db.scalar(select(AssessmentAnswer).where(AssessmentAnswer.submission_id == submission.id,
                                                            AssessmentAnswer.question_id == source.question_id))
        assert confirmed.value_source == 'nurse' and confirmed.source_message_ids == source.source_message_ids
        source.source_message_ids = []; source.extraction_confidence = .1; db.commit()
        db.refresh(confirmed)
        assert confirmed.source_message_ids and float(confirmed.extraction_confidence) == .7
    assert data(collect(s, row))['latest_submission_id'] == saved['latest_submission_id']  # 已成功旧请求不追加


@pytest.mark.parametrize('failure', ['missing_binding', 'wrong_version', 'empty_text', 'deleted_message', 'wrong_role',
                                    'changed_value', 'unknown_candidate', 'professional'])
def test_invalid_candidate_cannot_create_formal_submission(evidence, failure):
    s = evidence; row = s['candidate']('b16' if failure == 'professional' else 'b13')
    with base.SessionLocal() as db:
        setup, message = db.get(InteractionEvent, row['setup']), db.get(InteractionMessage, row['message'])
        if failure == 'missing_binding': setup.deleted = 1
        if failure == 'wrong_version': setup.event_payload = {'versions': {'not-this-scale': 999999}}
        if failure == 'empty_text': message.content_text = '  \n\t'
        if failure == 'deleted_message': message.deleted = 1
        if failure == 'wrong_role': message.role_type = 'AI'
        db.commit()
    if failure == 'changed_value': row['values']['q1'] = 's1'
    if failure == 'unknown_candidate': row['answer'] = 999999999
    result = collect(s, row)
    assert result.status_code == 409, result.text[:300]
    with base.SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(AssessmentSubmission).where(
            AssessmentSubmission.assessment_instance_id == row['tool']['instance_id'],
            AssessmentSubmission.submission_type == 'nurse_independent')) == 0
    if failure == 'professional':
        visible = data(s['client'].get(s['path'] + '/outpatient-ai', headers=s['h']['N']))['tools']
        assert not any(tool['instance_id'] == row['tool']['instance_id'] for tool in visible)
        assert collect(s, row, ai_candidate_ids={}).status_code == 200  # 仍允许责任职工正式手工采集


def test_voice_transcript_is_valid_patient_evidence(evidence):
    s = evidence; row = s['candidate']()
    with base.SessionLocal() as db:
        message = db.get(InteractionMessage, row['message'])
        message.content_text = None; message.asr_text = '合成患者语音转写原话'
        db.commit()
    row['review_hash']=next(c['review_hash'] for t in data(s['client'].get(s['path']+'/outpatient-ai',headers=s['h']['N']))['tools']
                            for c in t['candidates'] if c['candidate_id']==row['answer'])
    assert data(collect(s, row))['total_score'] == 0


def test_other_staff_and_cross_task_cannot_adopt_candidate(evidence):
    s = evidence; row = s['candidate']()
    route = f"{s['path']}/standard-tools/{row['tool']['instance_id']}"
    body = {'expected_version_hash': row['tool']['version_hash'], 'expected_submission_id': None,
            'answers': row['values'], 'ai_candidate_ids': {'q1': row['answer']}}
    assert s['client'].post(route, headers=s['h']['O'], json=body).status_code == 403
    with base.SessionLocal() as db:
        task = db.get(CareTask, int(s['task']))
        instance = db.get(AssessmentInstance, row['tool']['instance_id'])
        request = dict(patient_id=task.patient_id, encounter_id=task.encounter_id,
                       scale_ids=[instance.scale_id], collection_mode='traditional_form')
    child = data(s['client'].post('/api/tasks', headers=s['h']['N'], json=request))['task_id']
    other = data(s['client'].get(f'/api/tasks/{child}/standard-tools', headers=s['h']['N']))[0]
    assert s['client'].post(f"/api/tasks/{child}/standard-tools/{other['instance_id']}", headers=s['h']['N'], json=body).status_code == 409
