"""21项共处同一任务：真实PG/Redis，问题ID隔离、来源与版本回放。"""
import copy
import os
from concurrent.futures import ThreadPoolExecutor
import pytest
from sqlalchemy import select, func
from test_scale_release_live import release_context, command
from test_b16_collection_live import setup_b16, answers_for, patient_cookie
from test_standard_tools_live import SAMPLES
from app.models import base, AssessmentSubmission, AssessmentInstance

pytestmark=pytest.mark.skipif(os.getenv('TEST_WEEK2_LIVE_SERVICES')!='1',reason='需显式开启隔离PG/Redis')
EXPECTED={'b01':0,'b02':0,'b03':12,'b04':0,'b05':2,'b06':0,'b07':None,'b08':3,'b09':0,'b10':0,'b11':0,'b12':None,'b13':6,'b14':0,'b15':12,'b16':6,'b17':None,'b18':None,'b19':14,'b20':None,'b21':None}


def test_all_21_in_one_task_keep_sources_scores_and_old_versions(release_context,monkeypatch):
    from app.celery_app.tasks import nursing_plan_worker
    monkeypatch.setattr(nursing_plan_worker,'delay',lambda *_:None)
    client,prefix,_,h=release_context
    task,path,q,drafts,templates,pid,eid=setup_b16(release_context,tuple(EXPECTED))
    codes={value['scale_id']:code for code,value in drafts.items()}
    assert len(codes)==21
    cookie=patient_cookie(pid,eid)
    try:
        # q1存在于不同工具，禁止按模糊题码归入任意一项。
        ambiguous=client.put(path+'/questionnaire/draft',headers=cookie,json={'task_id':task,'answers':{'q1':'s0'}})
        assert ambiguous.status_code==422,ambiguous.text
        with base.SessionLocal() as db:
            assert db.scalar(select(func.count()).select_from(AssessmentSubmission).join(AssessmentInstance,AssessmentInstance.id==AssessmentSubmission.assessment_instance_id).where(AssessmentInstance.task_id==int(task)))==0
        answers={}
        expected_raw={code:{} for code in EXPECTED}
        for question in q['questions']:
            if question['staff_only']:continue
            code=codes[question['scale_id']]
            if templates[code]['format']=='cga.scale.v2':
                raw=SAMPLES[code][0]
                if question['question_code'] in raw:answers[str(question['id'])]=raw[question['question_code']]
            else:
                option=min(question['options'],key=lambda o:o['clinical_score'] if o['clinical_score'] is not None else 0)['option_code']
                answers[str(question['id'])]=[option] if question['question_type']=='multiple_choice' else option
            if str(question['id']) in answers:expected_raw[code][question['question_code']]=answers[str(question['id'])]
        req={'task_id':task,'answers':answers}
        saved=client.post(path+'/questionnaire/submit',headers=cookie,json=req)
        assert saved.status_code==200,saved.text
        first=client.get(path+'/tool-results',headers=h['N']).json()['data']
        assert sum(r['submission_id'] is not None for r in first)==11
        assert len({r['submission_id'] for r in first if r['submission_id'] is not None})==11
        assert saved.json()['data']['status']=='in_progress'
        assert client.get(path+'/tool-results',headers=cookie).status_code==401
    finally:client.post('/api/patients/logout',headers=cookie)
    tools=client.get(path+'/standard-tools',headers=h['N']).json()['data']
    assert len(tools)==13
    professional={t['tool'] for t in tools if t['collector']=='staff'}
    assert len(professional)==10
    jobs=[]
    for tool in tools:
        if tool['tool'] not in professional:continue
        raw=answers_for(templates['b16']) if tool['tool']=='b16' else SAMPLES[tool['tool']][0]
        if tool['tool']=='b18':raw=dict.fromkeys(['low_bmi','weight_loss','reduced_intake','severe_disease'],False)
        expected_raw[tool['tool']]=copy.deepcopy(raw)
        jobs.append((tool,raw))
    def collect_and_retry(job):
        tool,raw=job
        body={'expected_version_hash':tool['version_hash'],'expected_submission_id':tool['latest_submission_id'],'answers':raw}
        route=f"{path}/standard-tools/{tool['instance_id']}"
        response=client.post(route,headers=h['N'],json=body)
        assert response.status_code==200,response.text
        submission=response.json()['data']['latest_submission_id']
        replay=client.post(route,headers=h['N'],json=body)
        assert replay.status_code==200,replay.text
        assert replay.json()['data']['latest_submission_id']==submission
    # 同一任务不同工具并发写入，不能覆盖其他工具或丢失最终进度。
    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(collect_and_retry,jobs))
    with base.SessionLocal() as db:
        counts=dict(db.execute(select(AssessmentSubmission.submission_type,func.count()).join(AssessmentInstance,AssessmentInstance.id==AssessmentSubmission.assessment_instance_id).where(AssessmentInstance.task_id==int(task)).group_by(AssessmentSubmission.submission_type)).all())
        assert counts=={'patient_self':11,'nurse_independent':10}
    results=client.get(path+'/tool-results',headers=h['N']).json()['data']
    assert len(results)==21 and len({r['submission_id'] for r in results})==21
    by_code={r['standard_tool_code'].removeprefix('cga_'):r for r in results}
    assert {code:r['total_score'] for code,r in by_code.items()}==EXPECTED
    for code,row in by_code.items():
        assert row['version_hash']==drafts[code]['content_hash'] and row['source']==templates[code]['source']
        assert row['raw_values']==expected_raw[code],code
        assert row['submitter_type']==('nurse' if code in professional else 'patient')
        assert all(a['value_source']==('nurse' if code in professional else 'patient_input') for a in row['answers'])
    assert by_code['b12']['result_kind']=='manual_judgment_pending'
    assert by_code['b13']['result_kind']=='requires_clinical_review'
    assert by_code['b19']['result_kind']=='requires_clinical_review'
    assert by_code['b18']['result_kind']=='not_triggered' and len(by_code['b18']['raw_values'])==4
    assert client.get(path+'/questionnaire',headers=h['N']).json()['data']['status']=='submitted'
    for role in ['C','O']:
        assert client.get(path+'/tool-results',headers=h[role]).status_code==403
    created=client.post('/api/report-versions/task/'+task,headers=h['N'],json={'limitations':'21工具同任务合成验收：保留原文待核定、非评分及未触发说明，非临床签署。'})
    assert created.status_code==200,created.text
    report=created.json()['data'];scales=report['report']['scales']
    assert len(scales)==21 and {r['scale_id']:r['total_score'] for r in scales}=={drafts[c]['scale_id']:v for c,v in EXPECTED.items()}
    assert all(r['version_hash']==drafts[codes[r['scale_id']]]['content_hash'] for r in scales)
    for scale in scales:
        code=codes[scale['scale_id']]
        assert scale['result_summary']==by_code[code]['result_summary']
        assert scale['answered_count']==len(expected_raw[code])
        bucket='nurse_count' if code in professional else 'self_count'
        assert scale['source_stat'][bucket]==len(expected_raw[code])
    assert report['report']['overall_stat']['nurse_count']==sum(len(expected_raw[c]) for c in professional)
    assert report['report']['overall_stat']['self_count']==sum(len(expected_raw[c]) for c in EXPECTED if c not in professional)
    assert report['state']=='draft' and report['report']['status']=='submitted'
    assert client.get(f"/api/report-versions/{report['id']}/word",headers=h['N']).status_code==409
    assert client.get(f"/api/report-versions/{report['id']}",headers=h['C']).status_code==403
    # 只更改合成副本的来源标记，不改变临床题目、阈值或计算器。
    newer=copy.deepcopy(templates['b01']);newer['source']+='；合成修订副本，不作为正式标准'
    response=client.post('/api/scale-releases',headers=h['C'],json=newer)
    assert response.status_code==200,response.text
    new_draft=response.json()['data'];assert new_draft['id']!=drafts['b01']['id']
    route=f"/api/scale-releases/{new_draft['id']}"
    pending=client.post(route+'/submit',headers=h['C'],json=command(new_draft)).json()['data']
    assert client.post(route+'/publish',headers=h['D'],json=command(pending,clinical_source_confirmed=True)).status_code==200
    assert client.get(path+'/tool-results',headers=h['N']).json()['data']==results
    assert client.get(f"/api/report-versions/{report['id']}",headers=h['N']).json()['data']==report
    new_task=client.post('/api/tasks',headers=h['N'],json={'patient_id':pid,'encounter_id':eid,'scale_ids':[drafts['b01']['scale_id']],'collection_mode':'traditional_form'})
    assert new_task.status_code==200,new_task.text
    fresh=client.get(f"/api/tasks/{new_task.json()['data']['task_id']}/tool-results",headers=h['N']).json()['data'][0]
    assert fresh['version_hash']==new_draft['content_hash'] and fresh['source']==newer['source']
    assert fresh['standard_tool_code'] is None and fresh['result_kind']=='not_collected'
