"""代答范围口径

作用：把真实量表题目映射到协助授权的范围编码，判定某道题在本次授权下能否由
协助人代答。映射是服务端固定口径，前端只负责展示，不参与判定。
"""

from __future__ import annotations

from dataclasses import dataclass

from app.services.assistance_authorization_service import ASSIST_SCOPE_OPTIONS

SCOPE_LABELS = dict(ASSIST_SCOPE_OPTIONS)

# 整表可协助：量表编码 -> 允许的范围编码
SCALE_SCOPE_DEFAULTS: dict[str, frozenset[str]] = {
    "adl": frozenset({"adl"}),
    "cga_b01": frozenset({"adl"}),
    "nrs2002": frozenset({"nutrition"}),
}

# 整表不得代答：压疮与跌倒量表需要专业观察和现场测试
NON_ASSISTABLE_SCALES = frozenset({"braden_pressure_injury", "fall_risk"})

# 单题不得代答：意识、皮肤等需要现场观察或仪器测量的项目
SELF_ONLY_QUESTION_CODES = frozenset(
    {
        "consciousness",
        "skin_condition",
        "temperature",
        "pulse",
        "respiration",
        "blood_pressure",
        "height_cm",
        "weight_kg",
        "bmi",
    }
)

# 单题可协助：题目编码 -> 允许的范围编码
QUESTION_SCOPES: dict[str, frozenset[str]] = {
    "past_history": frozenset({"history"}),
    "allergy_history": frozenset({"medication"}),
    "drug_dependence": frozenset({"medication"}),
    "daily_caregiver": frozenset({"care_need"}),
    "accompanying_person": frozenset({"care_need"}),
    "self_care_ability": frozenset({"care_need", "adl"}),
    "diet": frozenset({"care_need"}),
    "sleep": frozenset({"sleep"}),
    "urination": frozenset({"continence"}),
    "defecation": frozenset({"continence"}),
    "limb_activity": frozenset({"adl"}),
    "language_expression": frozenset({"sensory"}),
}

_EMPTY: frozenset[str] = frozenset()


@dataclass(frozen=True)
class AssistVerdict:
    """单题代答判定结果，供服务层拼装错误信息。"""

    allowed: bool
    reason: str
    scopes: frozenset[str]


def allowed_scopes(scale_code: str, question_code: str) -> frozenset[str]:
    """返回该题允许代答的范围编码；空集合表示仅本人可答。"""
    if scale_code in NON_ASSISTABLE_SCALES:
        return _EMPTY
    if question_code in SELF_ONLY_QUESTION_CODES:
        return _EMPTY
    scoped = QUESTION_SCOPES.get(question_code)
    if scoped is not None:
        return scoped
    return SCALE_SCOPE_DEFAULTS.get(scale_code, _EMPTY)


def evaluate(
    *,
    scale_code: str,
    question_code: str,
    granted_scope: list[str] | tuple[str, ...] | None,
) -> AssistVerdict:
    """判定一道题能否在本次授权下由协助人代答。"""
    if scale_code in NON_ASSISTABLE_SCALES:
        return AssistVerdict(False, "该量表需专业观察或现场测试，不能由协助人代答", _EMPTY)
    if question_code in SELF_ONLY_QUESTION_CODES:
        return AssistVerdict(False, "该题需本人现场作答或由医务人员测量", _EMPTY)
    scopes = allowed_scopes(scale_code, question_code)
    if not scopes:
        return AssistVerdict(False, "该题未开放代答，只能由本人作答", _EMPTY)
    granted = set(granted_scope or [])
    if not scopes & granted:
        labels = "、".join(SCOPE_LABELS.get(code, code) for code in sorted(scopes))
        return AssistVerdict(False, f"本次授权范围未包含该题所需范围（{labels}）", scopes)
    return AssistVerdict(True, "", scopes)
