"""B.16既有版本专业采集与跨方样例边界。"""
import json
from copy import deepcopy
from pathlib import Path
import pytest
from pydantic import ValidationError
from app.services.standard_collection_policy import collection_spec, staff_only, LEGACY_B16_POLICY
from app.schemas.tool_execution import DispositionDecision, ToolResult

ROOT=Path(__file__).resolve().parents[3]
def template(code):
    return json.loads((ROOT/f'frontend/public/scale-templates/wst888/{code}.json').read_text(encoding='utf8'))

def test_b16_alias_uses_staff_policy_without_a_new_calculator():
    data=template('b16');data['scale_code']='institution_alias'
    assert staff_only(data)
    spec=collection_spec(data)
    assert spec['code']=='b16' and spec['policy_id']==LEGACY_B16_POLICY
    assert spec['template']['format']=='cga.scale.v1' and spec['calculator_id'] is None
    assert spec['conditions']=={}
    assert not staff_only(template('b01'))
    assert staff_only(template('b03'))
    changed=deepcopy(data);changed['sections'][0]['questions'][0]['options'][0]['score']=999
    assert collection_spec(changed) is None

def test_alignment_samples_separate_zero_progress_disposition_and_typed_refs():
    data=json.loads((ROOT/'docs/api/samples/tool-progress-alignment-synthetic.json').read_text(encoding='utf8'))
    assert data['synthetic_only']
    for item in data['tools']:
        assert item['collection_state'] not in {'refused','cannot_complete','not_applicable'}
        if item['collection_result'] is not None: ToolResult.model_validate(item['collection_result'])
        if item['disposition'] is not None:
            decision=DispositionDecision.model_validate(item['disposition'])
            assert decision.reason_text.strip()
            broken=deepcopy(item['disposition']);broken['reason_text']='   '
            with pytest.raises(ValidationError):DispositionDecision.model_validate(broken)
            if decision.disposition=='not_applicable':
                assert decision.rule_ref and {r.kind for r in decision.evidence_refs}=={'screening_record','protected_file'}
                broken=deepcopy(item['disposition']);broken['evidence_refs']=[9011]
                with pytest.raises(ValidationError):DispositionDecision.model_validate(broken)
    first=data['tools'][0]
    assert first['collection_result']['total_score']==0 and first['collection_state']=='pending_review' and first['disposition'] is None
