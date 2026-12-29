"""固定核对时看到的候选快照；合成候选、真实PG/Redis/Cookie。"""
import os
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier, Event
import pytest
from sqlalchemy import select, func
from test_ai_evidence_live import evidence, collect
from test_scale_release_live import release_context
from test_collection_path_live import data
from app.models import base, AssessmentAnswer, AssessmentAnswerOption, AssessmentScore, AssessmentSubmission, InteractionMessage, InteractionSession
from app.services import questionnaire_service as qs

pytestmark=pytest.mark.skipif(os.getenv('TEST_WEEK2_LIVE_SERVICES')!='1',reason='需隔离服务')

@pytest.mark.parametrize('changed', ['confidence','text','asr','source_ids','option_label'])
def test_same_candidate_id_and_value_cannot_hide_changed_evidence(evidence, changed):
    s=evidence; row=s['candidate']()
    with base.SessionLocal() as db:
        answer=db.get(AssessmentAnswer,row['answer']); message=db.get(InteractionMessage,row['message'])
        if changed=='confidence': answer.extraction_confidence=.2
        if changed=='text': message.content_text='合成：另一段未经此次核对的原话'
        if changed=='asr': message.asr_text='合成：新增语音转写'
        if changed=='source_ids': answer.source_message_ids=[]
        if changed=='option_label':
            db.scalar(select(AssessmentAnswerOption).where(AssessmentAnswerOption.assessment_answer_id==answer.id)).option_label_snapshot='合成新标签'
        db.commit()
    response=collect(s,row)
    assert response.status_code==409,response.text[:300]
    with base.SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(AssessmentSubmission).where(
            AssessmentSubmission.assessment_instance_id==row['tool']['instance_id'],
            AssessmentSubmission.submission_type=='nurse_independent'))==0
    if changed in {'confidence','text'}:
        row['review_hash']=next(c['review_hash'] for t in data(s['client'].get(s['path']+'/outpatient-ai',headers=s['h']['N']))['tools']
                                for c in t['candidates'] if c['candidate_id']==row['answer'])
        assert data(collect(s,row))['total_score']==0

def test_id_without_review_snapshot_is_rejected(evidence):
    s=evidence; row=s['candidate']()
    assert collect(s,row,ai_candidate_hashes={}).status_code==409

def test_two_sessions_same_confirmation_is_replayed_once(evidence):
    s=evidence; row=s['candidate'](); client=s['client']
    client.cookies.clear()
    # 复用实际账号建立第二份Redis会话，而非覆写鉴权。
    with base.SessionLocal() as db:
        from app.models import StaffAccount
        staff_no=db.get(StaffAccount,s['accounts']['N']).staff_no
    data(client.post('/api/auth/staff/login',json={'staff_no':staff_no,'password':'release-synthetic-only'}))
    header={'Cookie':'; '.join(f'{k}={v}' for k,v in client.cookies.items())};client.cookies.clear()
    start=Barrier(2,timeout=5)
    def run(h):
        start.wait()
        return collect({**s,'h':{**s['h'],'N':h}},row)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures=[pool.submit(run,h) for h in (s['h']['N'],header)]
            results=[data(f.result(timeout=12)) for f in futures]
        assert results[0]['latest_submission_id']==results[1]['latest_submission_id']
        assert results[0]['total_score']==0
        with base.SessionLocal() as db:
            score=db.scalar(select(AssessmentScore).where(AssessmentScore.submission_id==results[0]['latest_submission_id']))
            assert score.calculation_detail['ai_candidate_hashes']=={row['question']:row['review_hash']}
    finally: client.post('/api/auth/staff/logout',headers=header)

def test_confirmation_holds_evidence_until_formal_commit(evidence, monkeypatch):
    s=evidence; row=s['candidate'](); entered,release,attempted=Event(),Event(),Event()
    save=qs._save_score
    def gate(*args,**kwargs):
        entered.set(); assert release.wait(8)
        return save(*args,**kwargs)
    monkeypatch.setattr(qs,'_save_score',gate)
    def update():
        with base.SessionLocal() as db:
            answer=db.get(AssessmentAnswer,row['answer'])
            answer.extraction_confidence=.1
            attempted.set(); db.commit()
    with ThreadPoolExecutor(max_workers=2) as pool:
        confirmed=pool.submit(collect,s,row)
        try:
            assert entered.wait(6)
            changed=pool.submit(update); assert attempted.wait(5)
            from concurrent.futures import TimeoutError
            with pytest.raises(TimeoutError): changed.result(timeout=.25)
        finally: release.set()
        result=data(confirmed.result(timeout=10)); changed.result(timeout=10)
    with base.SessionLocal() as db:
        rows=list(db.scalars(select(AssessmentAnswer).where(AssessmentAnswer.submission_id==result['latest_submission_id'])))
        assert float(next(a for a in rows if a.source_message_ids).extraction_confidence)==.7

@pytest.mark.parametrize('kind',['other_session','deleted','ai'])
def test_review_snapshot_never_exposes_unrelated_or_removed_quotes(evidence,kind):
    s=evidence; row=s['candidate'](); extra=None
    try:
        with base.SessionLocal() as db:
            message=db.get(InteractionMessage,row['message'])
            if kind=='deleted': message.deleted=1
            if kind=='ai': message.role_type='AI'
            if kind=='other_session':
                original=db.get(InteractionSession,row['session'])
                other=InteractionSession(session_no=original.session_no+'-X',task_id=original.task_id,
                    patient_id=original.patient_id,encounter_id=original.encounter_id,participant_type='patient',
                    interaction_type=original.interaction_type,channel_type='text',session_status='active',started_at=original.started_at)
                db.add(other);db.flush();extra=other.id
                message.interaction_session_id=extra
            db.commit()
        visible=data(s['client'].get(s['path']+'/outpatient-ai',headers=s['h']['N']))['tools']
        field=next(c for t in visible for c in t['candidates'] if c['candidate_id']==row['answer'])
        assert field['review_sources']==[]
        assert collect(s,row).status_code==409
    finally:
        if extra:
            with base.SessionLocal() as db:
                db.delete(db.get(InteractionSession,extra));db.commit()
