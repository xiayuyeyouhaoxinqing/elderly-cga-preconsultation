"""P1 初筛、进度、处置与现场记录 DTO。"""

from typing import Annotated, Literal

from pydantic import AwareDatetime, Field, JsonValue, StrictBool

from app.schemas.tool_execution import DispositionDecision, EvidenceRef, OperatorSnapshot, StrictModel, ToolResult

ToolCode = Annotated[str, Field(pattern=r"^cga_b(0[1-9]|1[0-9]|2[01])$")]
RequestKey = Annotated[str, Field(min_length=1, max_length=96, pattern=r"^[A-Za-z0-9._:-]+$")]
ShortReason = Annotated[str, Field(min_length=1, max_length=2000)]
Applicability = Literal["pending_rule", "applicable", "not_applicable"]
CollectionState = Literal["pending", "in_progress", "pending_onsite", "pending_review", "completed"]
FieldState = Literal["draft", "submitted", "confirmed", "returned"]
ScreeningName = Literal[
    "mobility_difficulty", "urinary_symptoms", "constipation_bother", "insomnia_bother",
    "chronic_pain", "pain_self_report_possible", "pressure_injury_indicator",
    "swallowing_screen_positive", "nutrition_screen_positive",
]


class HearingChoice(StrictModel):
    tool_code: Literal["cga_b06", "cga_b07"]
    reason_text: ShortReason


class NutritionChoice(StrictModel):
    tool_code: Literal["cga_b18", "cga_b19"]
    reason_text: ShortReason


class VersionedRequest(StrictModel):
    expected_version_no: int = Field(ge=0)
    request_key: RequestKey


class ScreeningRequest(VersionedRequest):
    answers: dict[ScreeningName, StrictBool] = Field(default_factory=dict)
    hearing_choice: HearingChoice | None = None
    nutrition_choice: NutritionChoice | None = None


class DispositionRequest(VersionedRequest):
    disposition: Literal["refused", "cannot_complete", "not_applicable"]
    reason_code: str = Field(min_length=1, max_length=64)
    reason_text: ShortReason
    rule_ref: str | None = Field(default=None, min_length=1, max_length=256)
    evidence_refs: list[EvidenceRef] = Field(default_factory=list, max_length=100)


class ToolProgressItem(StrictModel):
    tool_code: ToolCode
    tool_name: str
    applicability: Applicability
    collection_state: CollectionState
    collection_result: ToolResult | None
    disposition: DispositionDecision | None
    override_reason: str | None
    requires_onsite: bool
    updated_by: str | None
    updated_at: AwareDatetime | None


class TaskProgress(StrictModel):
    task_id: int
    task_no: str
    version_no: int
    path_version: str | None
    screening_completed: bool
    screening_answers: dict[ScreeningName, StrictBool]
    hearing_choice: HearingChoice | None = None
    nutrition_choice: NutritionChoice | None = None
    progress_stage: Literal["collecting", "pending_onsite", "pending_review", "completed"]
    tools: list[ToolProgressItem]
    updated_at: AwareDatetime


class RepeatedMeasurement(StrictModel):
    question_code: str = Field(min_length=1, max_length=64)
    value: JsonValue
    measured_at: AwareDatetime | None = None


class FieldPayload(StrictModel):
    raw_values: dict[str, JsonValue] = Field(default_factory=dict, max_length=100)
    repeated_measurements: list[RepeatedMeasurement] = Field(default_factory=list, max_length=100)


class FieldRecordWrite(VersionedRequest):
    payload: FieldPayload
    restrictions: list[ShortReason] = Field(default_factory=list, max_length=25)
    evidence_refs: list[EvidenceRef] = Field(default_factory=list, max_length=100)


class FieldRecordCreate(FieldRecordWrite):
    tool_code: ToolCode


class FieldRecordDecision(VersionedRequest):
    note: ShortReason


class FieldCapabilities(StrictModel):
    can_edit: bool
    can_submit: bool
    can_confirm: bool


class EvidenceFile(StrictModel):
    id: int
    file_no: str
    original_name: str
    media_type: str
    byte_size: int
    sha256: str
    category: str
    created_at: AwareDatetime


class FieldRecord(StrictModel):
    id: int
    task_id: int
    tool_code: ToolCode
    record_no: str
    version_no: int
    state: FieldState
    payload: FieldPayload
    restrictions: list[str]
    evidence_refs: list[EvidenceRef]
    evidence_files: list[EvidenceFile]
    operator: OperatorSnapshot
    recorded_at: AwareDatetime
    content_hash: str
    decision_note: str | None
    capabilities: FieldCapabilities
