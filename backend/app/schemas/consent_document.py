"""机构知情同意文书配置、版本与发布契约。"""
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.protected_file import ProtectedFileDto

ClinicalStatus = Literal["pending_clinical", "confirmed"]


class ConsentInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class ClauseInput(ConsentInput):
    clause_code: str = Field(min_length=1, max_length=64)
    clause_title: str = Field(min_length=1, max_length=160)
    original_content: str = Field(min_length=1, max_length=20000)
    patient_content: str = Field(default="", max_length=20000)
    confirmation_required: bool = True
    teachback_required: bool = False
    sort_no: int = 0


class ConsentDocumentCreateRequest(ConsentInput):
    consent_code: str = Field(min_length=1, max_length=64)
    consent_name: str = Field(min_length=1, max_length=160)
    consent_type: str = Field(default="outpatient_assessment", min_length=1, max_length=64)


class ConsentVersionCreateRequest(ConsentInput):
    version_code: str = Field(min_length=1, max_length=64)
    full_text: str = Field(min_length=1, max_length=200000)
    clinical_status: ClinicalStatus = "pending_clinical"
    source_file_id: int | None = Field(default=None, gt=0)
    effective_time: datetime | None = None
    expire_time: datetime | None = None
    clauses: list[ClauseInput] = Field(default_factory=list, max_length=200)


class ConsentVersionUpdateRequest(ConsentInput):
    full_text: str = Field(min_length=1, max_length=200000)
    clinical_status: ClinicalStatus | None = None
    source_file_id: int | None = Field(default=None, gt=0)
    effective_time: datetime | None = None
    expire_time: datetime | None = None
    clauses: list[ClauseInput] | None = Field(default=None, max_length=200)


class ConsentPublishRequest(ConsentInput):
    clinical_status: ClinicalStatus = "pending_clinical"
    note: str = Field(default="", max_length=2000)
    effective_time: datetime | None = None


class ConsentClauseDto(BaseModel):
    id: int
    clause_code: str
    clause_title: str
    original_content: str
    patient_content: str
    confirmation_required: bool
    teachback_required: bool
    sort_no: int


class ConsentVersionDto(BaseModel):
    id: int
    version_code: str
    publish_status: str
    clinical_status: str
    effective_time: datetime | None
    expire_time: datetime | None
    full_text: str
    content_hash: str
    clauses: list[ConsentClauseDto]
    source_file: ProtectedFileDto | None
    created_at: datetime
    updated_at: datetime


class ConsentDocumentDto(BaseModel):
    id: int
    consent_code: str
    consent_name: str
    consent_type: str
    status: str
    versions: list[ConsentVersionDto]
    created_at: datetime
    updated_at: datetime
