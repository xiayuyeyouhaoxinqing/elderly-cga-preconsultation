"""12项工具真实上传、责任职工采集与固定报告回放。"""
import json
import os
from datetime import UTC, datetime
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import select

from test_scale_release_live import release_context, command
from app.models import base, Patient, PatientEncounter, AssessmentSubmission, AssessmentScore, CareTask
from app.configs.app_config import get_app_config
from app.services.patient_service import create_patient_session

pytestmark=pytest.mark.skipif(os.getenv('TEST_WEEK2_LIVE_SERVICES')!='1',reason='需显式开启隔离服务')

SAMPLES={
 'b03':({'parallel':'held','semi':'held','tandem':10,'walk_completed':True,'walk1':4.81,'walk2':6.21,
         'chair_completed':True,'chair':11.19,'observation':'合成操作记录，非真实检查'},12,'良好'),
 'b05':({'q1':True,'q2':False,'q3':False},2,'视功能较差'),
 'b07':({'left_words':'金鱼、自行车、花园、黄色','right_words':'茶杯、树木、白云、门窗','left':2,'right':3,'observation':'合成逐词反馈'},None,'阳性'),
 'b08':({'words':'苹果、桌子、硬币','clock_target':'11点10分','clock_correct':True,'recall':1,'observation':'合成三步观察'},3,'阴性'),
 'b12':({'duration_months':12,'symptom_months':6,'symptoms':['incomplete'],'stool':['type1']},None,'由医务人员判断'),
 'b13':({f'q{i}':'s3' if i<=2 else 's0' for i in range(1,9)},6,'重叠'),
 'b15':({'intubated':True,'face':'s4','arms':'s4','ventilation':'s4'},12,'疼痛程度越高'),
 'b17':({'grade':'g1','seconds':5,'observation':'合成记录：一次喝完无呛咳'},None,'正常'),
 'b18':({'low_bmi':True,'weight_loss':False,'reduced_intake':False,'severe_disease':False,'nutrition':'s1','disease':'s1','age':70},3,'存在营养风险'),
 'b19':({'intake':'s2','weight':'s3','mobility':'s2','stress':'s2','psychology':'s2','method':'calf','calf':31},14,'未给出'),
 'b20':({'age':70,'sex':'female','loss6':6,'loss_over6':0,'bmi':22,'dxa':5.3,'energy':50,'energy_days':8,'reduced_days':0,'gi':False,'acute_inflammation':False,'chronic_inflammation':False},None,'中度'),
 'b21':({'acute':True,'fluctuation':False,'attention':True,'thought':False,'consciousness':True},None,'符合谵妄'),
}


def setup_tool(context, code):
    client,prefix,_,headers=context
    payload=json.loads((Path(__file__).resolve().parents[3]/f'frontend/public/scale-templates/wst888/{code}.json').read_text(encoding='utf8'))
    payload['scale_code']=prefix
    uploaded=client.post('/api/scale-releases',json=payload,headers=headers['C'])
    assert uploaded.status_code==200,uploaded.text
    draft=uploaded.json()['data'];route=f"/api/scale-releases/{draft['id']}"
    pending=client.post(route+'/submit',json=command(draft),headers=headers['C']).json()['data']
    assert client.post(route+'/publish',json=command(pending,clinical_source_confirmed=True),headers=headers['D']).status_code==200
    with base.SessionLocal() as db:
        patient=Patient(patient_no=prefix,patient_name='合成12项标准工具验证');db.add(patient);db.flush()
        encounter=PatientEncounter(encounter_no=prefix,patient_id=patient.id,admission_time=datetime.now(UTC),encounter_status='在院')
        db.add(encounter);db.flush();patient_id,encounter_id=patient.id,encounter.id;db.commit()
    response=client.post('/api/tasks',headers=headers['N'],json={'patient_id':patient_id,'encounter_id':encounter_id,
                         'scale_ids':[draft['scale_id']],'collection_mode':'traditional_form'})
    assert response.status_code==200,response.text
    task=str(response.json()['data']['task_id']);path=f'/api/tasks/{task}/standard-tools'
    tool=client.get(path,headers=headers['N']).json()['data'][0]
    return task,path,tool,draft,patient_id,encounter_id


@pytest.mark.parametrize('code',list(SAMPLES))
def test_live_standard_tool_collect_and_report(release_context, code):
    client,_,_,headers=release_context
    task,path,tool,draft,patient_id,encounter_id=setup_tool(release_context,code)
    answers,total,result=SAMPLES[code]
    route=f"{path}/{tool['instance_id']}"
    req={'expected_version_hash':tool['version_hash'],'expected_submission_id':None,'answers':answers}
    assert client.post(route,json=req,headers=headers['C']).status_code==403
    invalid=client.post(route,json={**req,'answers':{}},headers=headers['N'])
    assert invalid.status_code==422,invalid.text
    if code not in {'b05','b12','b13'}:
        token=create_patient_session(patient_id=patient_id,encounter_id=encounter_id)
        cookie={'Cookie':f'{get_app_config().security.patient_session_cookie}={token}'}
        try:
            assert client.post(route,json=req,headers=cookie).status_code==401
            rejected=client.post(f'/api/tasks/{task}/questionnaire/submit',json={'task_id':task,'answers':answers},headers=cookie)
            assert rejected.status_code==403,rejected.text
        finally:client.post('/api/patients/logout',headers=cookie)
    response=client.post(route,json=req,headers=headers['N'])
    assert response.status_code==200,response.text
    saved=response.json()['data']
    assert saved['total_score']==total and result in saved['result_summary']
    assert saved['answers']==answers
    with base.SessionLocal() as db:
        score=db.scalar(select(AssessmentScore).where(AssessmentScore.submission_id==saved['latest_submission_id']))
        assert score.calculation_detail['calculator'].endswith(code+'_v1')
        if total is None: assert score.score_value is None and score.score_type=='qualitative'
    assert client.post(route,json=req,headers=headers['N']).json()['data']['latest_submission_id']==saved['latest_submission_id']
    assert client.post(route,json={**req,'clinical_note':'冲突修改'},headers=headers['N']).status_code==409
    assert client.get(path,headers=headers['O']).status_code==403
    report=client.post(f'/api/report-versions/task/{task}',json={'limitations':'合成工程验证，非临床签署'},headers=headers['N'])
    assert report.status_code==200,report.text
    scale=report.json()['data']['report']['scales'][0]
    assert scale['total_score']==total and result in scale['result_summary']
    assert scale['version_hash']==draft['content_hash'] and scale['version_source']==draft['source']
    assert scale['source_stat']['nurse_count']==len(answers)
    if code=='b15':assert '发声（非插管）' not in str(scale['sections'])


def test_live_concurrent_standard_revision_and_old_report(release_context):
    client,_,_,headers=release_context
    task,path,tool,_,_,_=setup_tool(release_context,'b13');route=f"{path}/{tool['instance_id']}"
    req={'expected_version_hash':tool['version_hash'],'expected_submission_id':None,'answers':SAMPLES['b13'][0]}
    def write(note):return client.post(route,json={**req,'clinical_note':note},headers=headers['N'])
    with ThreadPoolExecutor(max_workers=2) as pool:responses=list(pool.map(write,['合成意见甲','合成意见乙']))
    assert sorted(r.status_code for r in responses)==[200,409]
    latest=client.get(path,headers=headers['N']).json()['data'][0]
    old=client.post(f'/api/report-versions/task/{task}',json={'limitations':'合成旧版'},headers=headers['N']).json()['data']
    new={**req,'expected_submission_id':latest['latest_submission_id'],'answers':dict.fromkeys(req['answers'],'s0')}
    assert client.post(route,json=new,headers=headers['N']).status_code==200
    assert client.get(f"/api/report-versions/{old['id']}",headers=headers['N']).json()['data']==old
    with base.SessionLocal() as db:
        assert len(list(db.scalars(select(AssessmentSubmission).where(AssessmentSubmission.assessment_instance_id==tool['instance_id']))))==2


@pytest.mark.parametrize('code',['b05','b12','b13'])
def test_live_patient_standard_self_collection(release_context,monkeypatch,code):
    from app.celery_app.tasks import nursing_plan_worker
    monkeypatch.setattr(nursing_plan_worker,'delay',lambda *_:None)
    client,_,_,headers=release_context
    task,_,_,_,patient,encounter=setup_tool(release_context,code)
    token=create_patient_session(patient_id=patient,encounter_id=encounter)
    cookie={'Cookie':f'{get_app_config().security.patient_session_cookie}={token}'}
    try:
        response=client.post(f'/api/tasks/{task}/questionnaire/submit',headers=cookie,
                            json={'task_id':task,'answers':SAMPLES[code][0]})
        assert response.status_code==200,response.text
        score=response.json()['data']['scores'][0]
        assert score['total_score']==SAMPLES[code][1] and SAMPLES[code][2] in score['result_summary']
    finally:client.post('/api/patients/logout',headers=cookie)


def test_live_two_staff_cannot_both_claim_unassigned_task(release_context):
    client,_,accounts,headers=release_context
    task,path,tool,_,_,_=setup_tool(release_context,'b21')
    with base.SessionLocal() as db:
        db.get(CareTask,int(task)).assigned_nurse_id=None;db.commit()
    req={'expected_version_hash':tool['version_hash'],'expected_submission_id':None,'answers':SAMPLES['b21'][0]}
    def write(role):return role,client.post(f"{path}/{tool['instance_id']}",json=req,headers=headers[role])
    with ThreadPoolExecutor(max_workers=2) as pool:responses=list(pool.map(write,['N','O']))
    assert sorted(r.status_code for _,r in responses)==[200,403]
    winner=next(role for role,r in responses if r.status_code==200)
    with base.SessionLocal() as db:assert db.get(CareTask,int(task)).assigned_nurse_id==accounts[winner]


def test_live_standard_review_preserves_structured_results(release_context,monkeypatch):
    from app.celery_app.tasks import nursing_plan_worker
    monkeypatch.setattr(nursing_plan_worker,'delay',lambda *_:None)
    client,_,_,headers=release_context
    task,path,tool,_,_,_=setup_tool(release_context,'b21')
    response=client.post(f"{path}/{tool['instance_id']}",json={'expected_version_hash':tool['version_hash'],
        'expected_submission_id':None,'answers':SAMPLES['b21'][0]},headers=headers['N'])
    assert response.status_code==200,response.text
    route=f'/api/tasks/{task}/questionnaire'
    snapshot=client.get(route,headers=headers['N']).json()['data']
    answers={str(a['question_id']):a['display_value'] for a in snapshot['answers']}
    body={'task_id':task,'nurse_answers':answers,'status':'confirmed','expected_submission_id':snapshot['submission_id']}
    changed={**body,'nurse_answers':{key:'错误改动' for key in answers}}
    assert client.post(f'/api/tasks/{task}/review',json=changed,headers=headers['N']).status_code==422
    review=client.post(f'/api/tasks/{task}/review',json=body,headers=headers['N'])
    assert review.status_code==200,review.text
    reread=client.get(route,headers=headers['N']).json()['data']
    assert reread['scores']==snapshot['scores'] and reread['answers']==snapshot['answers']
    assert reread['status']=='confirmed'
    revision=client.post(f'/api/report-versions/task/{task}',json={'limitations':''},headers=headers['N'])
    assert revision.status_code==200,revision.text
    draft=revision.json()['data'];report_path=f"/api/report-versions/{draft['id']}"
    assert client.post(report_path+'/submit',json={'expected_hash':draft['content_hash'],
        'reviewer_id':release_context[2]['D']},headers=headers['N']).status_code==200
    signed=client.post(report_path+'/decision/sign',json={'expected_hash':draft['content_hash'],
        'note':'合成工程验证，检查非评分工具的报告签署链路','confirmed':True},headers=headers['D'])
    assert signed.status_code==200,signed.text
    assert signed.json()['data']['report']['scales'][0]['total_score'] is None
    assert client.get(report_path+'/word',headers=headers['N']).status_code==200


@pytest.mark.parametrize(('code','answers','total','absent'),[
    ('b18',dict.fromkeys(['low_bmi','weight_loss','reduced_intake','severe_disease'],False),None,{'nutrition','disease','age'}),
    ('b15',{'intubated':False,'face':'s1','arms':'s2','vocal':'s3'},6,{'ventilation'}),
    ('b19',{'intake':'s2','weight':'s3','mobility':'s2','stress':'s2','psychology':'s2','method':'bmi','bmi':23},14,{'calf'}),
])
def test_live_conditional_alternate_branches(release_context,code,answers,total,absent):
    client,_,_,headers=release_context
    task,path,tool,_,_,_=setup_tool(release_context,code)
    req={'expected_version_hash':tool['version_hash'],'expected_submission_id':None,'answers':answers}
    response=client.post(f"{path}/{tool['instance_id']}",json=req,headers=headers['N'])
    assert response.status_code==200,response.text
    assert response.json()['data']['total_score']==total
    snapshot=client.get(f'/api/tasks/{task}/questionnaire',headers=headers['N']).json()['data']
    assert not absent & {q['question_code'] for q in snapshot['questions']}
    assert snapshot['scores'][0]['total_score']==total
    bad={**req,'expected_submission_id':response.json()['data']['latest_submission_id'],
         'answers':{**answers,next(iter(absent)):1}}
    assert client.post(f"{path}/{tool['instance_id']}",json=bad,headers=headers['N']).status_code==422
