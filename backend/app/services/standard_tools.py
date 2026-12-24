"""WS/T 888—2026固定版本计算；只处理已验证原始值，不执行上传表达式。"""
import json
import re
from datetime import date
from decimal import Decimal
from functools import lru_cache
from pathlib import Path


@lru_cache(maxsize=1)
def catalog():
    return json.loads((Path(__file__).resolve().parents[1] / 'standards/wst888_v1.json').read_text(encoding='utf8'))


def tool_code(snapshot):
    identifier = snapshot.get('standard_tool')
    for code in catalog():
        if identifier == f'wst888_2026_{code}_v1': return code
    return None


def active(condition, values):
    if not condition: return True
    if 'any' in condition: return any(active(c, values) for c in condition['any'])
    return condition['code'] in values and values[condition['code']] in condition['values']


def active_questions(code, values):
    spec = catalog()[code]
    return [q for section in spec['template']['sections'] for q in section['questions']
            if active(spec['conditions'].get(q['code']), values)]


def validate_template(data):
    from app.schemas.scale_release import UploadSection
    code = tool_code(data)
    if not code: raise ValueError('未知或不支持的固定计算器版本')
    canonical = catalog()[code]['template']
    sections = [UploadSection.model_validate(s).model_dump(mode='json') for s in canonical['sections']]
    if data['sections'] != sections or data['source'] != canonical['source'] or data['rules']:
        raise ValueError('固定标准计算器必须使用其原始字段、选项、边界与来源；修改需新增计算器版本')


def validate_values(code, values, *, require_complete=True):
    spec = catalog()[code]
    validate_template_values(spec['template']['sections'], spec['conditions'], values, require_complete=require_complete)


def validate_template_values(sections, conditions, values, *, require_complete=True):
    all_questions = {q['code']:q for s in sections for q in s['questions']}
    if set(values) - set(all_questions): raise ValueError('存在未知字段')
    for key, value in values.items():
        q = all_questions[key]
        label=q['text']
        if not active(conditions.get(key), values): raise ValueError(f'本次不适用，请清除：{label}')
        kind = q['type']
        if kind == 'boolean' and type(value) is not bool: raise ValueError(f'请为“{label}”选择是或否')
        if kind in {'integer','decimal'}:
            if isinstance(value,bool): raise ValueError(f'“{label}”须填写数值')
            try: number = Decimal(str(value))
            except Exception as exc: raise ValueError(f'“{label}”须填写数值') from exc
            minimum, maximum = q.get('minimum'), q.get('maximum')
            if (not number.is_finite() or (minimum is not None and number < Decimal(str(minimum)))
                or (maximum is not None and number > Decimal(str(maximum)))):
                raise ValueError(f'“{label}”数值超出可录入范围，请核对')
            if kind == 'integer' and number != number.to_integral_value(): raise ValueError(f'“{label}”须填写整数')
        if kind in {'single_choice','multiple_choice'}:
            choices = {o['code'] for o in q['options']}
            if kind == 'single_choice' and (not isinstance(value,str) or value not in choices): raise ValueError(f'“{label}”选项无效，请重新选择')
            if kind == 'multiple_choice' and (not isinstance(value,list) or not value or
                any(not isinstance(v,str) or v not in choices for v in value) or len(set(value)) != len(value)):
                raise ValueError(f'“{label}”选项无效，请重新选择')
            if isinstance(value,list) and 'none' in value and len(value)>1: raise ValueError('无症状不能与其他选项并选')
        if kind in {'text','textarea'} and (not isinstance(value,str) or not value.strip()): raise ValueError(f'请填写“{label}”')
        if kind == 'date':
            try:
                if not isinstance(value, str) or date.fromisoformat(value).isoformat() != value:
                    raise ValueError()
            except ValueError as exc:
                raise ValueError(f'“{label}”须填写有效日期') from exc
    if require_complete:
        for q in all_questions.values():
            if not active(conditions.get(q['code']), values):
                continue
            required = q['required'] or q['code'] in conditions
            if required and q['code'] not in values: raise ValueError(f'请填写“{q["text"]}”')


def calculate(code, values):
    """返回(总分或None, 规则结果)，所有专业诊断保留医生确认语义。"""
    validate_values(code, values)
    a = values
    d = lambda key: Decimal(str(a[key]))
    s = lambda key: int(a[key][1:])
    if code == 'b03':
        for key in ('walk1','walk2','chair','tandem'):
            if key in a and d(key).normalize().as_tuple().exponent < -2: raise ValueError('测试时间须按0.01秒记录，不擅自补齐原表区间间隙')
        balance = int(a['parallel']=='held') + int(a.get('semi')=='held')
        if 'tandem' in a:
            balance += 2 if d('tandem')==10 else (1 if d('tandem')>=3 else 0)
        walk = 0
        if a['walk_completed']:
            t=min(d('walk1'),d('walk2'))
            walk=4 if t<Decimal('4.82') else (3 if t<=Decimal('6.20') else (2 if t<=Decimal('8.70') else 1))
        chair = 0
        if a['chair_completed']:
            t=d('chair'); chair=4 if t<=Decimal('11.19') else (3 if t<=Decimal('13.69') else (2 if t<=Decimal('16.69') else (1 if t<=60 else 0)))
        total=balance+walk+chair
        return total, '良好' if total>=10 else ('中等' if total>=7 else '较差')
    if code == 'b05':
        total=3-sum(a.values())
        notes=[text for key,text in [('q1','视力有问题，应考虑是否有白内障等病变'),
               ('q2','视力、视野有问题，应考虑是否有白内障、青光眼等病变'),
               ('q3','应考虑是否有黄斑变性和视网膜病变')] if a[key]]
        return total, ['视功能差','视功能差','视功能较差','视功能良好'][total] + ('；原表提示：'+'；'.join(notes) if notes else '')
    if code == 'b07':
        words = [re.split(r'[\s、，,；;]+', a[key].strip()) for key in ('left_words','right_words')]
        if any(len(row)!=4 or len(set(row))!=4 for row in words) or set(words[0]) & set(words[1]):
            raise ValueError('两侧各记录4个不同词语，两侧词语须不同，以逗号或顿号分隔')
        return None, '耳语试验阳性' if min(d('left'),d('right'))<3 else '耳语试验阴性'
    if code == 'b08':
        if len(set(re.split(r'[\s、，,；;]+',a['words'].strip())))!=3: raise ValueError('须记录3个不同词语，以逗号或顿号分隔')
        total=int(d('recall'))+2*int(a['clock_correct'])
        return total, '认知功能障碍筛查阳性' if total<=2 else '认知功能障碍筛查阴性'
    if code == 'b12':
        if d('symptom_months')>d('duration_months'): raise ValueError('有症状时间不能长于症状开始以来持续时间')
        return None, '由医务人员判断是否存在便秘及便秘类型'
    if code == 'b13':
        total=sum(s(f'q{i}') for i in range(1,9))
        return total, '无睡眠障碍' if total<=3 else ('可能有睡眠障碍' if total<=5 else ('原标准6分判定重叠，待临床复核' if total==6 else '存在睡眠障碍'))
    if code == 'b15':
        return s('face')+s('arms')+s('ventilation' if a['intubated'] else 'vocal'), '总分越高，说明患者的疼痛程度越高。'
    if code == 'b17':
        grade=a['grade']
        result = ('正常' if d('seconds')<=5 else '可疑异常') if grade=='g1' else ('可疑异常' if grade=='g2' else '异常')
        return None, f'{grade[1:]}级；{result}'
    if code == 'b18':
        if not any(a[key] for key in ['low_bmi','weight_loss','reduced_intake','severe_disease']):
            return None, '初筛全否，未触发终筛；每隔1周再次评估'
        total=s('nutrition')+s('disease')+int(d('age')>=70)
        return total, '存在营养风险，启动营养干预计划（由医生确认）' if total>=3 else '每周复评；如计划腹部大手术，行预防性营养干预（由医生确认）'
    if code == 'b19':
        extra = (0 if d('bmi')<19 else (1 if d('bmi')<21 else (2 if d('bmi')<23 else 3))) if a['method']=='bmi' else (0 if d('calf')<31 else 3)
        total=sum(s(key) for key in ['intake','weight','mobility','stress','psychology'])+extra
        return total, '营养不良风险' if total<=11 else '原标准未给出＞11分风险等级，需结合临床判断'
    if code == 'b20':
        male=a['sex']=='male'
        thresholds={'dxa':Decimal('7.0') if male else Decimal('5.4'), 'bia':Decimal('7.0') if male else Decimal('5.7'),
                    'ffmi':Decimal(17) if male else Decimal(15)}
        muscle=any(key in a and d(key)<bound for key,bound in thresholds.items())
        low_bmi=d('bmi')<(Decimal('18.5') if d('age')<70 else Decimal(20))
        phenotype=d('loss6')>5 or d('loss_over6')>10 or low_bmi or muscle
        etiology=(d('energy')<=50 and d('energy_days')>7) or d('reduced_days')>14 or a['gi'] or a['acute_inflammation'] or a['chronic_inflammation']
        if phenotype and etiology:
            severe=d('loss6')>10 or d('loss_over6')>20 or low_bmi
            return None, ('符合重度营养不良组合标准' if severe else '符合中度营养不良组合标准')+'，待医生确认诊断'
        if etiology and not any(key in a for key in thresholds): return None, '已知表现型未满足且肌肉指标未测，资料不足，待临床复核'
        return None, '当前记录未满足营养不良诊断组合条件，待医生确认'
    if code == 'b21':
        positive=(a['acute'] or a['fluctuation']) and a['attention'] and (a['thought'] or a['consciousness'])
        return None, '符合谵妄组合条件，待医生确认诊断' if positive else '当前记录未满足谵妄组合条件，待医生确认'
    raise ValueError('不支持的标准工具')
