"""A/B交接的标准身份、处置证据与空值边界。"""
from copy import deepcopy
from datetime import UTC, datetime

import pytest
from pydantic import ValidationError

from app.schemas.tool_execution import DispositionDecision
from app.services.tool_execution_service import execution_contract, identify_standard, result_kind


def test_contract_contains_21_tools_and_safe_alternatives():
    contract=execution_contract()
    assert len(contract.tools)==21
    by_code={t.tool_code:t for t in contract.tools}
    assert by_code['cga_b03'].requires_onsite
    assert by_code['cga_b16'].requires_onsite and not by_code['cga_b16'].collector_enforced
    assert by_code['cga_b15'].collector_enforced
    assert 'cga_b07' in by_code['cga_b06'].alternatives
    assert by_code['cga_b04'].alternatives==[]
    assert contract.content_hash==execution_contract().content_hash


def test_identity_uses_clinical_content_not_just_scale_name_or_code():
    from pathlib import Path
    import json
    root=Path(__file__).resolve().parents[3]/'frontend/public/scale-templates/wst888'
    for path in root.glob('*.json'):
        data=json.loads(path.read_text(encoding='utf8'))
        assert identify_standard(data)==path.stem
    data=json.loads((root/'b01.json').read_text(encoding='utf8'))
    alias=deepcopy(data);alias['scale_code']='synthetic_alias'
    assert identify_standard(alias)=='b01'
    changed=deepcopy(data);changed['sections'][0]['questions'][0]['options'][0]['score']=999
    assert identify_standard(changed) is None


def test_uncollected_zero_untriggered_and_ambiguous_are_distinct():
    assert result_kind('b13',False,None,None,{})=='not_collected'
    assert result_kind('b13',True,0,'无睡眠障碍',{})=='score'
    assert result_kind('b13',True,6,'原标准6分判定重叠，待临床复核',{})=='requires_clinical_review'
    assert result_kind('b18',True,None,'初筛全否，未触发终筛',{'raw_values':dict.fromkeys(['low_bmi','weight_loss','reduced_intake','severe_disease'],False)})=='not_triggered'
    assert result_kind('b12',True,None,'由医务人员判断',{})=='manual_judgment_pending'
    assert result_kind('b07',True,None,'耳语试验阴性',{})=='qualitative'


def decision(**changes):
    return dict(tool_code='cga_b03',disposition='cannot_complete',reason_code='physical_limitation',
        reason_text='合成：无法安全完成步行测试',operator={'staff_id':1,'staff_no':'TEST','staff_name':'合成操作员'},
        decided_at=datetime.now(UTC),**changes)


def test_disposition_requires_appropriate_reason_and_audit_fields():
    assert DispositionDecision.model_validate(decision()).disposition=='cannot_complete'
    for update in [{'reason_text':''},{'reason_code':'screening_negative'},{'decided_at':datetime.now()}, {'operator':None}]:
        body=decision();body.update(update)
        with pytest.raises(ValidationError):DispositionDecision.model_validate(body)


def test_inapplicable_requires_rule_evidence_and_valid_alternative():
    body=decision();body.update(disposition='not_applicable',reason_code='alternative_selected',
        tool_code='cga_b06',alternative_tool_code='cga_b07',rule_ref='合成路径版本',evidence_refs=[{'kind':'screening_record','id':1}])
    assert DispositionDecision.model_validate(body).alternative_tool_code=='cga_b07'
    body.update(tool_code='cga_b04',alternative_tool_code='cga_b05')
    with pytest.raises(ValidationError):DispositionDecision.model_validate(body)
    body.update(tool_code='cga_b03',reason_code='screening_negative',alternative_tool_code=None,evidence_refs=[])
    with pytest.raises(ValidationError):DispositionDecision.model_validate(body)


def test_result_kind_never_uses_display_text_as_screening_evidence():
    assert result_kind('b18', True, None, '初筛全否，未触发终筛', {}) == 'qualitative'
    assert result_kind('b13', True, 0, None, {}) == 'score'
    assert result_kind('b16', True, 19, None, {}) == 'requires_clinical_review'
    assert result_kind('b19', True, 12, None, {}) == 'requires_clinical_review'
    assert result_kind('b12', True, None, None, {'clinical_note': '合成医务意见'}) == 'qualitative'
    assert result_kind(None, True, 0, '名称仿冒标准', {}) == 'unrecognized'


def test_frozen_legacy_templates_match_shipped_content():
    from pathlib import Path
    import json
    root = Path(__file__).resolve().parents[2]
    legacy = json.loads((root/'app/standards/wst888_legacy_v1.json').read_text(encoding='utf8'))
    assert len(legacy) == 9
    for code, data in legacy.items():
        assert data == json.loads((root.parent/f'frontend/public/scale-templates/wst888/{code}.json').read_text(encoding='utf8'))
    assert execution_contract().disposition_schema['additionalProperties'] is False
