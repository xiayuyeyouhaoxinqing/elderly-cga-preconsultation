"""A/B交接契约：只读结果与处置结构校验，不授予写权限。"""
from datetime import datetime
from typing import Any, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator
from app.schemas.scale_release import UploadSection

ALTERNATIVES = {'cga_b06': ['cga_b07'], 'cga_b07': ['cga_b06'],
                'cga_b14': ['cga_b15'], 'cga_b15': ['cga_b14'],
                'cga_b18': ['cga_b19'], 'cga_b19': ['cga_b18']}
REASONS = {
    'not_applicable': {'screening_negative': '前置筛查未触发', 'alternative_selected': '选择互选工具',
                       'manual_not_applicable': '专业人员判断不适用'},
    'refused': {'declined': '受评估者拒绝'},
    'cannot_complete': {'physical_limitation': '身体能力限制', 'communication_barrier': '沟通障碍',
        'unable_to_understand': '无法理解操作', 'acute_safety_risk': '急性安全风险',
        'equipment_unavailable': '设备不可用', 'cannot_obtain_measurement': '无法取得测量值',
        'left_before_completion': '完成前离开', 'other': '其他原因'},
}

class StrictModel(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)

class OperatorSnapshot(StrictModel):
    staff_id: int = Field(gt=0)
    staff_no: str = Field(min_length=1, max_length=64)
    staff_name: str = Field(min_length=1, max_length=128)

class EvidenceRef(StrictModel):
    kind: Literal['screening_record', 'field_record', 'assessment_answer', 'assessment_submission', 'protected_file']
    id: int = Field(gt=0)

class DispositionDecision(StrictModel):
    tool_code: str = Field(pattern=r'^cga_b(0[1-9]|1[0-9]|2[01])$')
    disposition: Literal['not_applicable', 'refused', 'cannot_complete']
    reason_code: str
    reason_text: str = Field(min_length=1, max_length=2000)
    operator: OperatorSnapshot
    decided_at: AwareDatetime
    rule_ref: str | None = Field(default=None, min_length=1, max_length=256)
    evidence_refs: list[EvidenceRef] = Field(default_factory=list, max_length=100)
    alternative_tool_code: str | None = None

    @model_validator(mode='after')
    def check_reason(self):
        if self.reason_code not in REASONS[self.disposition]:
            raise ValueError('处置与原因编码不匹配')
        if self.disposition == 'not_applicable' and (not self.rule_ref or not self.evidence_refs):
            raise ValueError('不适用必须关联路径规则与证据')
        if self.reason_code == 'alternative_selected':
            if self.alternative_tool_code not in ALTERNATIVES.get(self.tool_code, []):
                raise ValueError('不是标准允许的互选工具')
        elif self.alternative_tool_code is not None:
            raise ValueError('仅互选处置可指定替代工具')
        return self

class ToolContract(BaseModel):
    tool_code: str
    name: str
    source: str
    format: str
    calculator_id: str | None
    requires_onsite: bool
    recommended_collector: str
    collector_enforced: bool
    alternatives: list[str]
    prerequisite: str
    conditions: dict[str, Any]
    sections: list[UploadSection]

class ExecutionContract(BaseModel):
    contract_version: str
    content_hash: str
    tools: list[ToolContract]
    reasons: dict[str, dict[str, str]]
    disposition_schema: dict[str, Any]
    limitations: list[str]

class ToolResult(BaseModel):
    task_id: int
    instance_id: int
    scale_code: str
    standard_tool_code: str | None
    version_id: int
    version_code: str
    version_hash: str | None
    source: str | None
    calculator_id: str | None
    submission_id: int | None
    submission_status: str | None
    submission_type: str | None
    submitter_type: str | None
    submitter_id: int | None
    operator_snapshot: dict[str, Any] | None
    submitted_at: datetime | None
    raw_values: dict[str, Any]
    answers: list[dict[str, Any]]
    total_score: float | None
    result_summary: str | None
    risk_level: str | None
    result_kind: Literal['not_collected', 'draft', 'score', 'qualitative', 'not_triggered',
                         'manual_judgment_pending', 'requires_clinical_review', 'unrecognized', 'unverified_computation']
    clinical_note: str | None
    latest_review: dict[str, Any] | None
    disposition: None = None
