"""医护端评估进度、现场记录和现场附件。"""

from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, Header, UploadFile
from fastapi.responses import Response

from app.api.dependencies import DbSession, require_staff
from app.configs.app_config import get_app_config
from app.models import StaffAccount
from app.schemas.assessment_workflow import (
    DispositionRequest, EvidenceFile, FieldRecord, FieldRecordCreate, FieldRecordDecision, FieldRecordWrite,
    RequestKey, ScreeningRequest, TaskProgress, ToolCode, VersionedRequest,
)
from app.schemas.response import ApiResponse, ok
from app.services import assessment_field_service as field, assessment_path_service as path

router = APIRouter(prefix="/api", tags=["assessment-workflow"])
Staff = Annotated[StaffAccount, Depends(require_staff)]


@router.get("/tasks/{task_ref}/progress", response_model=ApiResponse[TaskProgress])
def read_progress(task_ref: str, db: DbSession, staff: Staff):
    return ok(path.read_progress(db, task_ref, staff))


@router.put("/tasks/{task_ref}/screening", response_model=ApiResponse[TaskProgress])
def save_screening(task_ref: str, request: ScreeningRequest, db: DbSession, staff: Staff):
    return ok(path.save_screening(db, task_ref, staff, request))


@router.put("/tasks/{task_ref}/tools/{tool_code}/disposition", response_model=ApiResponse[TaskProgress])
def save_disposition(task_ref: str, tool_code: ToolCode, request: DispositionRequest, db: DbSession, staff: Staff):
    return ok(path.save_disposition(db, task_ref, tool_code, staff, request))


@router.get("/tasks/{task_ref}/field-records", response_model=ApiResponse[list[FieldRecord]])
def list_records(task_ref: str, db: DbSession, staff: Staff, tool_code: ToolCode | None = None):
    return ok(field.list_records(db, task_ref, staff, tool_code))


@router.get("/field-records/{record_id}/history", response_model=ApiResponse[list[FieldRecord]])
def field_history(record_id: int, db: DbSession, staff: Staff):
    return ok(field.history(db, record_id, staff))


@router.post("/tasks/{task_ref}/field-records", response_model=ApiResponse[FieldRecord])
def create_record(task_ref: str, request: FieldRecordCreate, db: DbSession, staff: Staff):
    return ok(field.create_record(db, task_ref, staff, request))


@router.put("/field-records/{record_id}", response_model=ApiResponse[FieldRecord])
def edit_record(record_id: int, request: FieldRecordWrite, db: DbSession, staff: Staff):
    return ok(field.revise_record(db, record_id, staff, request, "update"))


@router.post("/field-records/{record_id}/submit", response_model=ApiResponse[FieldRecord])
def submit_record(record_id: int, request: VersionedRequest, db: DbSession, staff: Staff):
    return ok(field.revise_record(db, record_id, staff, request, "submit"))


@router.post("/field-records/{record_id}/decision/{decision}", response_model=ApiResponse[FieldRecord])
def decide_record(
    record_id: int, decision: Literal["confirm", "return"], request: FieldRecordDecision, db: DbSession, staff: Staff,
):
    return ok(field.revise_record(db, record_id, staff, request, decision))


@router.post("/files", response_model=ApiResponse[EvidenceFile])
def upload_file(
    db: DbSession, staff: Staff, task_id: Annotated[int, Form(gt=0)], file: Annotated[UploadFile, File()],
    category: Annotated[Literal["field_evidence"], Form()] = "field_evidence",
    request_key: Annotated[RequestKey | None, Header(alias="Idempotency-Key")] = None,
):
    data = file.file.read(get_app_config().files.max_bytes + 1)
    return ok(field.upload(db, task_id, staff, request_key, data, file.filename, file.content_type))


@router.get("/files/{file_no}/download")
def download_file(file_no: str, db: DbSession, staff: Staff):
    filename, data = field.download(db, file_no, staff)
    return Response(
        data, media_type="application/octet-stream",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename, safe='')}",
            "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        },
    )
