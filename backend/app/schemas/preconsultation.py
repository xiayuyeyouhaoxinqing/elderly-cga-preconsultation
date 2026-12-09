"""预问诊保存、来源和核验契约。"""

from datetime import datetime
from typing import Annotated, Literal
from pydantic import BaseModel, ConfigDict, Field

IntakeField = Literal[
    "chief_complaint", "current_illness", "medical_history", "allergies", "medications", "care_support",
]
IntakeStatus = Literal["draft", "submitted", "confirmed", "returned"]
IntakeText = Annotated[str, Field(max_length=4000)]


class PreconsultationWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_revision: int = Field(ge=0)
    request_id: str = Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    action: Literal["draft", "submit"]
    content: dict[IntakeField, IntakeText] = Field(default_factory=dict)
    sources: dict[IntakeField, Literal["patient", "assistance"]] = Field(default_factory=dict)


class PreconsultationReview(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_revision: int = Field(gt=0)
    request_id: str = Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    action: Literal["confirm", "return"]
    note: str = Field(default="", max_length=2000)


class PreconsultationSource(BaseModel):
    source: Literal["patient", "assistance"]
    recorded_at: datetime
    authorization_id: int | None = None
    helper_name: str | None = None
    helper_relation: str | None = None


class PreconsultationRevisionDto(BaseModel):
    revision: int
    status: IntakeStatus
    content: dict[IntakeField, str]
    sources: dict[IntakeField, PreconsultationSource]
    note: str | None = None
    actor_name: str
    recorded_at: datetime


class PreconsultationDto(BaseModel):
    task_id: int
    revision: int = 0
    status: IntakeStatus = "draft"
    content: dict[IntakeField, str] = Field(default_factory=dict)
    sources: dict[IntakeField, PreconsultationSource] = Field(default_factory=dict)
    note: str | None = None
    history: list[PreconsultationRevisionDto] = Field(default_factory=list)
