"""按不可变临床内容核验标准身份，避免采集策略与查询服务相互依赖。"""
import json
from functools import lru_cache
from pathlib import Path
from pydantic import ValidationError
from app.schemas.scale_release import ScaleUpload
from app.services import standard_tools

@lru_cache(maxsize=1)
def _templates():
    legacy = json.loads((Path(__file__).resolve().parents[1] / 'standards/wst888_legacy_v1.json').read_text(encoding='utf8'))
    return {**legacy, **{k: v['template'] for k, v in standard_tools.catalog().items()}}

def _clinical_shape(data):
    normalized = ScaleUpload.model_validate(data).model_dump(mode='json')
    return {k: normalized.get(k) for k in ('format', 'standard_tool', 'source', 'sections', 'rules')}

@lru_cache(maxsize=1)
def _canonical_shapes():
    return [(code, _clinical_shape(template)) for code, template in _templates().items()]

def identify_standard(snapshot):
    try:
        candidate = _clinical_shape(snapshot)
        for code, shape in _canonical_shapes():
            if candidate == shape:
                return code
    except (ValidationError, ValueError, TypeError, AttributeError):
        pass
    return None

