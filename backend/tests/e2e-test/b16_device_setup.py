"""显式启用隔离PG/Redis及已启动API/前端后运行；仅创建合成数据并清理。"""
import json
import os
from pathlib import Path
import subprocess
import sys

ROOT=Path(__file__).resolve().parents[3]
sys.path[:0]=[str(ROOT/'backend'),str(ROOT/'backend/tests/integ-test')]
from test_scale_release_live import release_context
from test_b16_collection_live import setup_b16,answers_for
from test_standard_tools_live import SAMPLES
from app.services.patient_service import create_patient_session
from app.configs.app_config import get_app_config

assert os.getenv('TEST_WEEK2_LIVE_SERVICES')=='1'
fixture=release_context.__wrapped__()
client,prefix,_,headers=next(fixture)
cookie=None
try:
    task,path,q,drafts,templates,pid,eid=setup_b16((client,prefix,_,headers),('b16','b03','b01'))
    tools=client.get(path+'/standard-tools',headers=headers['N']).json()['data']
    token=create_patient_session(patient_id=pid,encounter_id=eid)
    cookie_name=get_app_config().security.patient_session_cookie
    cookie={'Cookie':f'{cookie_name}={token}'}
    patient_questions=[x for x in q['questions'] if not x['staff_only']]
    professional=[x for x in q['questions'] if x['scale_id']==drafts['b16']['scale_id']]
    data=dict(staff=prefix+'N',task=task,tools=tools,samples={'b16':answers_for(templates['b16']),'b03':SAMPLES['b03'][0]},
        patient_id=str(pid),encounter_id=str(eid),patient_task=task,token=token,cookie_name=cookie_name,
        patient_questions=patient_questions,professional=professional)
    env={**os.environ,'STANDARD_BROWSER':json.dumps(data)}
    subprocess.run([os.environ.get('BROWSER_NODE','node'),str(Path(__file__).with_name('b16_devices.cjs'))],env=env,check=True)
    result=client.get(path+'/tool-results',headers=headers['N']).json()['data']
    assert {r['standard_tool_code']:r['total_score'] for r in result if r['standard_tool_code'] in {'cga_b16','cga_b03'}}=={'cga_b16':6,'cga_b03':12}
    ordinary=next(r for r in result if r['standard_tool_code']=='cga_b01')
    assert ordinary['result_kind']=='draft' and ordinary['submission_status'] in {'draft','in_progress'} and ordinary['total_score'] is None
    print('PASS: browser actual API submissions retain B16 v1 and B03 fixed result')
finally:
    if cookie:client.post('/api/patients/logout',headers=cookie)
    try:next(fixture)
    except StopIteration:pass
