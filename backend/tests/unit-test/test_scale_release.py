"""上传格式和状态机的负向边界。"""
import json
from types import SimpleNamespace

import pytest
from app.errors.handlers import AppError
from app.services.scale_release_service import parse_upload, check_transition


def payload():
    return {'format': 'cga.scale.v1', 'scale_code': 'synthetic_form', 'name': '合成工程验证表',
            'scale_type': 'functional', 'source': '合成数据，仅验证流程',
            'sections': [{'code': 'main', 'name': '主分组', 'questions': [
                {'code': 'q1', 'text': '工程验证条目', 'type': 'single_choice',
                 'options': [{'code': 'yes', 'label': '选项一', 'score': 1},
                             {'code': 'no', 'label': '选项二', 'score': 0}]}]}]}


def test_valid_upload_and_utf8_bom():
    body = json.dumps(payload(), ensure_ascii=False).encode('utf-8-sig')
    assert parse_upload(body).scale_code == 'synthetic_form'


@pytest.mark.parametrize('case', ['unknown_field', 'duplicate_question', 'invalid_options',
                                  'unknown_type', 'overlap', 'duplicate_json_key', 'oversize'])
def test_reject_invalid_upload(case):
    data = payload()
    if case == 'unknown_field': data['publish_status'] = '已发布'
    if case == 'duplicate_question': data['sections'][0]['questions'] *= 2
    if case == 'invalid_options': data['sections'][0]['questions'][0]['options'] = []
    if case == 'unknown_type': data['sections'][0]['questions'][0]['type'] = 'execute_python'
    if case == 'overlap':
        data['rules'] = [{'code':'r1','minimum':0,'maximum':2,'result':'A'},
                         {'code':'r2','minimum':2,'maximum':4,'result':'B'}]
    raw = json.dumps(data).encode()
    if case == 'duplicate_json_key': raw = b'{"format":"cga.scale.v1","format":"bad"}'
    if case == 'oversize': raw = b' ' * (1024 * 1024 + 1)
    with pytest.raises(AppError): parse_upload(raw)


@pytest.mark.parametrize('state,action,role,uploader,valid', [
    ('草稿','submit','config_admin',1,True), ('审核中','return','doctor',1,True),
    ('审核中','publish','doctor',1,True), ('草稿','publish','doctor',1,False),
    ('已发布','submit','config_admin',1,False), ('审核中','publish','config_admin',1,False),
    ('审核中','return','doctor',2,False), ('审核中','publish','doctor',2,False),
    ('审核中','submit','config_admin',1,False),
])
def test_transition_and_self_review(state, action, role, uploader, valid):
    version = SimpleNamespace(publish_status=state, upload_staff_id=uploader)
    staff = SimpleNamespace(id=2, role_code=role)
    if valid: check_transition(version, staff, action)
    else:
        with pytest.raises(AppError): check_transition(version, staff, action)
