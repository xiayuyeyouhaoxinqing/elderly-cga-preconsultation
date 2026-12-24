"""采集身份独立于计算器版本；不改写B.16原v1分值或历史内容。"""
from app.services import standard_tools
from app.services.standard_tool_identity import identify_standard, _templates

LEGACY_B16_POLICY = 'wst888_2026_b16_staff_collection_v1'

def collection_spec(snapshot):
    code = standard_tools.tool_code(snapshot)
    if code:
        return {**standard_tools.catalog()[code], 'code': code, 'policy_id': None,
                'calculator_id': snapshot['standard_tool']}
    if snapshot.get('format') == 'cga.scale.v1' and identify_standard(snapshot) == 'b16':
        return dict(code='b16', template=_templates()['b16'], collector='staff', conditions={},
                    policy_id=LEGACY_B16_POLICY, calculator_id=None)
    return None

def staff_only(snapshot):
    spec = collection_spec(snapshot)
    return bool(spec and spec['collector'] == 'staff')
