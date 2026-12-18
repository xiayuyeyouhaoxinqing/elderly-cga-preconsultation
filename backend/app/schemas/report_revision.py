"""综合评估报告草稿、分派和签署契约。"""
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.assessment_report import AssessmentReportDto


class ReportInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class ReportDraftRequest(ReportInput):
    expected_previous_id: int | None = Field(default=None, gt=0)
    limitations: str = Field(default="", max_length=4000)
    revision_reason: str = Field(default="", max_length=1000)


class ReportSubmitRequest(ReportInput):
    reviewer_id: int = Field(gt=0)
    expected_hash: str = Field(pattern=r"^[0-9a-f]{64}$")


class ReportDecisionRequest(ReportInput):
    expected_hash: str = Field(pattern=r"^[0-9a-f]{64}$")
    note: str = Field(min_length=1, max_length=4000)
    confirmed: bool = False


class ReportReviewerDto(BaseModel):
    id: int
    staff_name: str
    staff_no: str
    department_name: str | None


class ReportRevisionSummary(BaseModel):
    id: int
    task_id: int
    report_no: str
    version_no: int
    previous_revision_id: int | None
    patient_name: str | None
    state: Literal["draft", "pending_review", "returned", "signed"]
    created_at: datetime
    reviewer_staff_id: int | None
    signed_staff_no: str | None
    signed_staff_name: str | None
    signed_at: datetime | None


class ReportRevisionDto(ReportRevisionSummary):
    content_hash: str
    limitations: str
    revision_reason: str
    decision_note: str | None
    decided_at: datetime | None
    report: AssessmentReportDto
