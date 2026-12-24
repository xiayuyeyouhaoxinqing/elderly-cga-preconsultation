"""原标准边界、互选与非评分的独立验收。"""
import pytest

from app.services.standard_tools import calculate


def test_sleep_six_is_not_silently_resolved():
    for total, expected in [(0, '无睡眠障碍'), (3, '无睡眠障碍'), (4, '可能有睡眠障碍'),
                            (5, '可能有睡眠障碍'), (6, '原标准6分判定重叠，待临床复核'), (7, '存在睡眠障碍')]:
        values = dict.fromkeys([f'q{i}' for i in range(1, 9)], 's0')
        for i in range(total): values[f'q{i//3+1}'] = f's{i%3+1}'
        assert calculate('b13', values) == (total, expected)


def test_constipation_has_no_total_or_automatic_diagnosis():
    values = {'duration_months':12, 'symptom_months':6, 'symptoms':['incomplete'], 'stool':['type1']}
    assert calculate('b12', values) == (None, '由医务人员判断是否存在便秘及便秘类型')


def test_behavioral_pain_requires_exactly_one_airway_branch():
    assert calculate('b15', {'intubated':True, 'face':'s4', 'arms':'s4', 'ventilation':'s4'})[0] == 12
    assert calculate('b15', {'intubated':False, 'face':'s1', 'arms':'s1', 'vocal':'s1'})[0] == 3
    with pytest.raises(ValueError):
        calculate('b15', {'intubated':True, 'face':'s4', 'arms':'s4', 'ventilation':'s4', 'vocal':'s4'})


def test_nrs_untriggered_is_not_zero_and_age_seventy_counts():
    base = dict.fromkeys(['low_bmi', 'weight_loss', 'reduced_intake', 'severe_disease'], False)
    assert calculate('b18', base)[0] is None
    assert calculate('b18', {**base, 'low_bmi':True, 'nutrition':'s1', 'disease':'s1', 'age':69})[0] == 2
    assert calculate('b18', {**base, 'low_bmi':True, 'nutrition':'s1', 'disease':'s1', 'age':70})[0] == 3


@pytest.mark.parametrize(('bmi', 'points'), [(18.99,0),(19,1),(21,2),(23,3)])
def test_mna_bmi_boundaries_and_mutual_exclusion(bmi, points):
    values = {'intake':'s2','weight':'s3','mobility':'s2','stress':'s2','psychology':'s2','method':'bmi','bmi':bmi}
    assert calculate('b19', values)[0] == 11 + points
    with pytest.raises(ValueError): calculate('b19', {**values, 'calf':31})


def test_delirium_all_boolean_combinations():
    from itertools import product
    for acute, fluctuation, attention, thought, consciousness in product([False,True], repeat=5):
        values = dict(zip(['acute','fluctuation','attention','thought','consciousness'],
                          [acute,fluctuation,attention,thought,consciousness]))
        total, result = calculate('b21', values)
        assert total is None
        assert ('符合谵妄组合条件' in result) == ((acute or fluctuation) and attention and (thought or consciousness))


@pytest.mark.parametrize(('time','walk'), [(4.81,4),(4.82,3),(6.20,3),(6.21,2),(8.70,2),(8.71,1)])
def test_physical_walk_boundaries_use_best_of_two(time,walk):
    a={'parallel':'not_attempted','walk_completed':True,'walk1':time,'walk2':100,
       'chair_completed':False,'observation':'合成未尝试记录'}
    assert calculate('b03',a)[0]==walk
    with pytest.raises(ValueError):calculate('b03',{**a,'walk1':6.205})


@pytest.mark.parametrize(('time','points'),[(11.19,4),(11.20,3),(13.69,3),(13.70,2),(16.69,2),(16.70,1),(60,1),(60.01,0)])
def test_physical_chair_boundaries(time,points):
    assert calculate('b03',{'parallel':'not_attempted','walk_completed':False,
        'chair_completed':True,'chair':time,'observation':'合成观察'})[0]==points


@pytest.mark.parametrize(('time','result'),[(5,'正常'),(5.01,'可疑异常')])
def test_swallowing_first_grade_five_seconds_boundary(time,result):
    assert calculate('b17',{'grade':'g1','seconds':time,'observation':'合成观察'})==(None,'1级；'+result)


def test_glim_requires_phenotype_and_etiology_without_treating_unknown_as_no():
    a={'age':70,'sex':'female','loss6':0,'loss_over6':0,'bmi':22,'energy':50,'energy_days':8,
       'reduced_days':0,'gi':False,'acute_inflammation':False,'chronic_inflammation':False}
    assert '资料不足' in calculate('b20',a)[1]
    assert '中度' in calculate('b20',{**a,'dxa':5.39})[1]
    assert '未满足' in calculate('b20',{**a,'dxa':5.4})[1]
    assert '重度' in calculate('b20',{**a,'loss6':10.01})[1]
    assert '中度' in calculate('b20',{**a,'loss6':10})[1]
    assert '未满足' in calculate('b20',{**a,'loss6':6,'energy_days':7})[1]


def test_all_templates_are_fixed_and_v1_serialization_unchanged():
    import json
    from copy import deepcopy
    from pathlib import Path
    from app.services.standard_tools import catalog
    from app.services.scale_release_service import parse_upload
    from app.errors.handlers import AppError
    for spec in catalog().values():
        template=spec['template']
        assert parse_upload(json.dumps(template,ensure_ascii=False).encode()).format=='cga.scale.v2'
        changed=deepcopy(template);changed['sections'][0]['questions'][0]['text']='篡改字段'
        with pytest.raises(AppError):parse_upload(json.dumps(changed).encode())
    old=Path(__file__).resolve().parents[3]/'frontend/public/scale-templates/wst888/b01.json'
    assert 'standard_tool' not in parse_upload(old.read_bytes()).model_dump(mode='json')


@pytest.mark.parametrize(('sex','method','threshold'),[
    ('male','dxa',7),('female','dxa',5.4),('male','bia',7),('female','bia',5.7),
    ('male','ffmi',17),('female','ffmi',15),
])
def test_glim_muscle_sex_and_method_thresholds(sex,method,threshold):
    base={'age':70,'sex':sex,'loss6':0,'loss_over6':0,'bmi':22,'energy':50,'energy_days':8,
          'reduced_days':0,'gi':False,'acute_inflammation':False,'chronic_inflammation':False}
    assert '中度' in calculate('b20',{**base,method:threshold-0.01})[1]
    assert '未满足' in calculate('b20',{**base,method:threshold})[1]


@pytest.mark.parametrize(('calf','extra'),[(30.99,0),(31,3)])
def test_mna_calf_boundary(calf,extra):
    a={'intake':'s2','weight':'s3','mobility':'s2','stress':'s2','psychology':'s2','method':'calf','calf':calf}
    assert calculate('b19',a)[0]==11+extra


def test_vision_all_patterns_and_sleep_maximum():
    from itertools import product
    for pattern in product([False,True],repeat=3):
        total,result=calculate('b05',dict(zip(['q1','q2','q3'],pattern)))
        assert total==3-sum(pattern)
        assert ('白内障' in result)==(pattern[0] or pattern[1])
        assert ('黄斑变性' in result)==pattern[2]
    assert calculate('b13',dict.fromkeys([f'q{i}' for i in range(1,9)],'s3'))==(24,'存在睡眠障碍')


def test_whisper_and_cognition_and_swallowing_qualitative_cases():
    from itertools import product
    for left,right in product(range(5),repeat=2):
        a={'left_words':'金鱼、自行车、花园、黄色','right_words':'茶杯、白云、树木、门窗','left':left,'right':right,'observation':'合成观察'}
        assert ('阳性' in calculate('b07',a)[1])==(min(left,right)<3)
    for count,clock in product(range(4),[False,True]):
        total,result=calculate('b08',{'words':'苹果、桌子、硬币','clock_target':'11点10分','clock_correct':clock,'recall':count,'observation':'合成观察'})
        assert total==count+2*clock and ('阳性' in result)==(total<=2)
    for grade in ['g2','g3','g4','g5']:
        assert calculate('b17',{'grade':grade,'seconds':5,'observation':'合成观察'})==(None,grade[1:]+'级；'+('可疑异常' if grade=='g2' else '异常'))


def test_same_question_code_in_two_tools_requires_numeric_question_id():
    from types import SimpleNamespace
    from app.services.questionnaire_service import _question_maps
    rows=[(object(),None,None,SimpleNamespace(id=i,question_code='q1'),None) for i in [1,2]]
    by_code,by_id=_question_maps(rows)
    assert 'q1' not in by_code
    assert set(by_id)=={1,2}
