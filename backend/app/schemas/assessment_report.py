"""门诊评估报告 Schema。

作用：定义可打印、可归档的门诊综合评估报告契约，把问卷答案、来源标记与不可代答
项目汇总成一份只读快照。
"""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.assessment_followup import PlanContent
from app.schemas.assessment_workflow import FieldPayload
from app.schemas.tool_execution import OperatorSnapshot, ToolResult


class ReportPatientDto(BaseModel):
    """报告抬头使用的患者快照，取自评估实例，避免实时主档变动影响归档内容。"""

    patient_name: str | None = None
    sex: str | None = None
    age: int | None = None
    department_name: str | None = None
    bed_no: str | None = None
    inpatient_no: str | None = None
    encounter_no: str | None = None


class ReportAssistanceDto(BaseModel):
    """协助授权摘要；范围同时返回编码与中文标签，打印页不再维护映射。"""

    status: Literal["none", "active", "revoked"]
    helper_name: str | None = None
    helper_relation: str | None = None
    scope: list[str] = Field(default_factory=list)
    scope_labels: list[str] = Field(default_factory=list)
    authorized_at: datetime | None = None
    revoked_at: datetime | None = None


class ReportSourceStatDto(BaseModel):
    """按来源统计的答案数量与代答占比。"""

    self_count: int = 0
    assistance_count: int = 0
    nurse_count: int = 0
    ai_count: int = 0
    other_count: int = 0
    unanswered_count: int = 0
    assistance_ratio: float | None = None


class ReportItemDto(BaseModel):
    """报告中的单题结果，来源以中文标签直接给出。"""

    question_code: str
    question_text: str
    display_value: str | None = None
    unit: str | None = None
    value_source: str | None = None
    value_source_label: str
    assist_allowed: bool
    abnormal_flag: bool = False


class ReportSectionDto(BaseModel):
    """量表小节，保持问卷原有顺序。"""

    section_name: str | None = None
    items: list[ReportItemDto] = Field(default_factory=list)


class ReportScaleDto(BaseModel):
    """单张量表的结果、计分与来源统计。"""

    scale_id: int
    scale_name: str
    scale_version_id: int | None = None
    version_code: str | None = None
    version_source: str | None = None
    version_hash: str | None = None
    total_score: float | None = None
    risk_level: str | None = None
    result_summary: str | None = None
    answered_count: int = 0
    total_count: int = 0
    source_stat: ReportSourceStatDto
    sections: list[ReportSectionDto] = Field(default_factory=list)


class ReportCautionDto(BaseModel):
    """不可代答项目：报告附录里的现场核对清单。"""

    scale_name: str
    question_text: str
    reason: str
    answered: bool = False
    display_value: str | None = None


class ReportWorkflowFindingDto(BaseModel):
    tool_code: str
    source: Literal["disposition", "field_record"]
    reference_id: int
    version_no: int
    status: str
    notes: list[str]


class ReportPreconsultationDto(BaseModel):
    revision: int
    status: str
    content: dict[str, str]
    sources: dict[str, str]


class ReportPlanDto(PlanContent):
    plan_version_id: int
    plan_no: str
    version_no: int
    confirmed_by: OperatorSnapshot
    confirmed_at: datetime


class ReportFieldDto(BaseModel):
    id: int
    tool_code: str
    version_no: int
    state: str
    payload: FieldPayload
    restrictions: list[str]
    operator: OperatorSnapshot
    recorded_at: datetime


class ReportSourceDto(BaseModel):
    kind: str
    id: int
    version: str | None = None
    content_hash: str | None = None


class AssessmentReportDto(BaseModel):
    """门诊综合评估报告完整快照。"""

    task_id: int
    task_no: str
    report_title: str
    status: Literal[
        "not_started",
        "in_progress",
        "submitted",
        "returned",
        "confirmed",
    ]
    collection_mode: str
    patient: ReportPatientDto
    submitted_at: datetime | None = None
    submitter_type: str | None = None
    assistance: ReportAssistanceDto
    scales: list[ReportScaleDto] = Field(default_factory=list)
    overall_stat: ReportSourceStatDto
    cautions: list[ReportCautionDto] = Field(default_factory=list)
    workflow_findings: list[ReportWorkflowFindingDto] = Field(default_factory=list)
    preconsultation: ReportPreconsultationDto | None = None
    intervention_plan: ReportPlanDto | None = None
    tool_results: list[ToolResult] = Field(default_factory=list)
    field_records: list[ReportFieldDto] = Field(default_factory=list)
    data_sources: list[ReportSourceDto] = Field(default_factory=list)
    generated_at: datetime
