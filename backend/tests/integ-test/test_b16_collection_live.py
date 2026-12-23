"""真实PG/Redis下B.16原v1专业入口、混合任务、回放及并发。"""
import json
import os
from pathlib import Path
from datetime import UTC, datetime
from concurrent.futures import ThreadPoolExecutor
import pytest
from sqlalchemy import select, func
from test_scale_release_live import release_context, command
from app.models import base, Patient, PatientEncounter, AssessmentSubmission, AssessmentScore, AssessmentInstance
from app.services.patient_service import create_patient_session
from app.configs.app_config import get_app_config

pytestmark=pytest.mark.skipif(os.getenv('TEST_WEEK2_LIVE_SERVICES')!='1',reason='需隔离PG/Redis')

def setup_b16(context, codes=('b16', 'b01')):
    client,prefix,_,headers=context
    drafts={};templates={}
    for code in codes:
        payload=json.loads((Path(__file__).resolve().parents[3]/f'frontend/public/scale-templates/wst888/{code}.json').read_text(encoding='utf8'))
        templates[code]=payload
        payload['scale_code']=prefix+code
        res=client.post('/api/scale-releases',json=payload,headers=headers['C']);assert res.status_code==200,res.text
        draft=res.json()['data'];drafts[code]=draft;route=f"/api/scale-releases/{draft['id']}"
        pending=client.post(route+'/submit',json=command(draft),headers=headers['C']).json()['data']
        assert client.post(route+'/publish',json=command(pending,clinical_source_confirmed=True),headers=headers['D']).status_code==200
    with base.SessionLocal() as db:
        patient=Patient(patient_no=prefix,patient_name='B16专业入口合成验证');db.add(patient);db.flush()
        encounter=PatientEncounter(encounter_no=prefix,patient_id=patient.id,admission_time=datetime.now(UTC),encounter_status='在院')
        db.add(encounter);db.flush();pid,eid=patient.id,encounter.id;db.commit()
    task=client.post('/api/tasks',headers=headers['N'],json=dict(patient_id=pid,encounter_id=eid,scale_ids=[d['scale_id'] for d in drafts.values()],collection_mode='traditional_form')).json()['data']['task_id']
    path=f'/api/tasks/{task}'
    q=client.get(path+'/questionnaire',headers=headers['N']).json()['data']
    return str(task),path,q,drafts,templates,pid,eid

def answers_for(template, score='minimum'):
    return {q['code']: (min if score=='minimum' else max)(q['options'],key=lambda o:o['score'])['code'] for s in template['sections'] for q in s['questions']}

def patient_cookie(pid,eid):
    token=create_patient_session(patient_id=pid,encounter_id=eid)
    return {'Cookie':f'{get_app_config().security.patient_session_cookie}={token}'}

def test_live_patient_and_assistance_cannot_write_professional_mixed_task(release_context,monkeypatch):
    from app.celery_app.tasks import nursing_plan_worker
    monkeypatch.setattr(nursing_plan_worker,'delay',lambda *_:None)
    client,_,_,h=release_context
    task,path,q,drafts,templates,pid,eid=setup_b16(release_context)
    professional=[item for item in q['questions'] if item['scale_id']==drafts['b16']['scale_id']]
    assert len(professional)==6 and all(item['staff_only'] for item in professional)
    ordinary=[item for item in q['questions'] if not item['staff_only']]
    cookie=patient_cookie(pid,eid)
    try:
        for suffix,method in [('/draft',client.put),('/submit',client.post)]:
            for key in [str(professional[0]['id']),professional[0]['question_code']]:
                req=dict(task_id=task,answers={key:professional[0]['options'][0]['option_code']},answer_sources={key:'assistance'})
                res=method(path+'/questionnaire'+suffix,headers=cookie,json=req)
                assert res.status_code==403,res.text
        req=dict(task_id=task,answers={str(item['id']):item['options'][0]['option_code'] for item in ordinary})
        assert client.post(path+'/questionnaire/submit',headers=cookie,json=req).status_code==200
        current=client.get(path+'/questionnaire',headers=h['N']).json()['data']
        assert current['status']=='in_progress'
        assert not {a['question_id'] for a in current['answers']} & {p['id'] for p in professional}
        with base.SessionLocal() as db:
            iid=db.scalar(select(AssessmentInstance.id).where(AssessmentInstance.task_id==int(task),AssessmentInstance.scale_id==drafts['b16']['scale_id']))
            assert db.scalar(select(func.count()).select_from(AssessmentSubmission).where(AssessmentSubmission.assessment_instance_id==iid))==0
    finally:client.post('/api/patients/logout',headers=cookie)


def test_live_staff_b16_versions_validation_concurrency_and_report(release_context):
    client,_,_,h=release_context
    task,path,q,drafts,templates,_,_=setup_b16(release_context,('b16',))
    tools=client.get(path+'/standard-tools',headers=h['N']).json()['data']
    assert len(tools)==1 and tools[0]['tool']=='b16' and tools[0]['collector']=='staff'
    tool=tools[0];route=f"{path}/standard-tools/{tool['instance_id']}"
    req=dict(expected_version_hash=tool['version_hash'],expected_submission_id=None,answers=answers_for(templates['b16']))
    assert client.post(route,headers=h['C'],json=req).status_code==403
    assert client.post(route,headers=h['O'],json=req).status_code==403
    assert client.post(route,headers=h['N'],json={**req,'expected_version_hash':'0'*64}).status_code==409
    key=next(iter(req['answers']))
    for invalid in [{}, {**req['answers'],key:None},{**req['answers'],key:''},{**req['answers'],key:'bogus'},{**req['answers'],'unknown':'x'}]:
        result=client.post(route,headers=h['N'],json={**req,'answers':invalid})
        assert result.status_code in {400,422},result.text
    def write(note):return client.post(route,headers=h['N'],json={**req,'clinical_note':note})
    with ThreadPoolExecutor(max_workers=2) as pool: responses=list(pool.map(write,['合成专业观察甲','合成专业观察乙']))
    assert sorted(r.status_code for r in responses)==[200,409]
    saved=next(r for r in responses if r.status_code==200).json()['data']
    assert saved['total_score']==6
    retry={**req,'clinical_note':saved['clinical_note']}
    assert client.post(route,headers=h['N'],json=retry).json()['data']['latest_submission_id']==saved['latest_submission_id']
    old=client.post('/api/report-versions/task/'+task,headers=h['N'],json={'limitations':'合成专业记录'}).json()['data']
    current=client.get(path+'/tool-results',headers=h['N']).json()['data'][0]
    assert current['calculator_id'] is None and current['operator_snapshot']['staff_no']
    assert current['total_score']==6 and all(a['value_source']=='nurse' for a in current['answers'])
    new_req={**req,'expected_submission_id':saved['latest_submission_id'],'answers':answers_for(templates['b16'],'maximum'),'clinical_note':'合成高分观察'}
    new=client.post(route,headers=h['N'],json=new_req)
    assert new.status_code==200,new.text
    assert new.json()['data']['total_score']==23
    now=client.get(path+'/tool-results',headers=h['N']).json()['data'][0]
    assert now['risk_level'] is None and now['result_kind']=='requires_clinical_review'
    historical=client.get(f"{path}/tool-results/{tool['instance_id']}",params={'submission_id':saved['latest_submission_id']},headers=h['N']).json()['data']
    assert historical==current
    assert client.get(f"/api/report-versions/{old['id']}",headers=h['N']).json()['data']==old
    snap=client.get(path+'/questionnaire',headers=h['N']).json()['data']
    review=dict(task_id=task,status='confirmed',expected_submission_id=snap['submission_id'],nurse_answers={str(a['question_id']):a['display_value'] for a in snap['answers']})
    bad={**review,'nurse_answers':{str(snap['answers'][0]['question_id']):'虚构覆盖'}}
    assert client.post(path+'/review',headers=h['N'],json=bad).status_code==422
    assert client.post(path+'/review',headers=h['N'],json=review).status_code==200
    assert client.get(path+'/tool-results',headers=h['N']).json()['data'][0]['total_score']==23
    with base.SessionLocal() as db:
        score=db.scalar(select(AssessmentScore).where(AssessmentScore.submission_id==now['submission_id']))
        assert score.calculation_detail['collection_policy']=='wst888_2026_b16_staff_collection_v1'
        assert 'calculator' not in score.calculation_detail


def test_live_preexisting_patient_b16_keeps_original_source_and_report(release_context):
    client,prefix,accounts,h=release_context
    task,path,q,drafts,templates,pid,eid=setup_b16(release_context,('b16',))
    tool=client.get(path+'/standard-tools',headers=h['N']).json()['data'][0]
    with base.SessionLocal() as db:
        old=AssessmentSubmission(submission_no=prefix+'OLD',assessment_instance_id=tool['instance_id'],submission_type='patient_self',
            submitter_type='patient',submitter_id=pid,submission_status='submitted',total_score=6,result_summary='合成旧系统患者自述记录')
        db.add(old);db.flush();old_id=old.id
        # 模拟入口限制上线前的真实v1患者答案，而不是由新患者接口绕过限制。
        from app.services import questionnaire_service as qs
        row=qs._load_instance_rows(db,int(task))[0]
        questions=qs._load_question_rows(db,[row]);options=qs._load_options(db,[r[3].id for r in questions])
        raw=answers_for(templates['b16'])
        for _,_,_,question,_ in questions:
            option_map={o.option_code:o for o in options[question.id]}
            parsed=qs._parse_value(question,raw[question.question_code],option_map)
            qs._upsert_answer(db,submission=old,question=question,parsed=parsed,option_map=option_map,actor='synthetic-old',value_source='patient_input')
        db.flush()
        from app.models import AssessmentAnswer
        answer_ids=list(db.scalars(select(AssessmentAnswer.id).where(AssessmentAnswer.submission_id==old.id)))
        qs._save_score(db,submission=old,instance=row[0],scale=row[1],version=row[2],answer_ids=answer_ids,creator='synthetic-old')
        old.total_question_count=6;old.answered_question_count=6;old.submitted_at=datetime.now(UTC)
        db.commit()
    old_result=client.get(path+'/tool-results',headers=h['N']).json()['data'][0]
    assert old_result['submitter_type']=='patient' and old_result['operator_snapshot'] is None
    report=client.post('/api/report-versions/task/'+task,headers=h['N'],json={'limitations':'合成旧版来源测试'}).json()['data']
    req=dict(expected_version_hash=tool['version_hash'],expected_submission_id=old_id,answers=answers_for(templates['b16'],'maximum'))
    result=client.post(f"{path}/standard-tools/{tool['instance_id']}",headers=h['N'],json=req)
    assert result.status_code==200,result.text
    cookie=patient_cookie(pid,eid)
    try:
        key=str(q['questions'][0]['id'])
        for method,suffix in [(client.put,'draft'),(client.post,'submit')]:
            res=method(f'{path}/questionnaire/{suffix}',headers=cookie,json=dict(task_id=task,answers={key:q['questions'][0]['options'][0]['option_code']}))
            assert res.status_code==403,res.text
    finally:client.post('/api/patients/logout',headers=cookie)
    assert client.get(f"{path}/tool-results/{tool['instance_id']}",params={'submission_id':old_id},headers=h['N']).json()['data']==old_result
    assert client.get(f"/api/report-versions/{report['id']}",headers=h['N']).json()['data']==report
