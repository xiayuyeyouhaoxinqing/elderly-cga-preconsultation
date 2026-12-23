"""综合评估报告版本、医生签署与固定版本下载。"""
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from app.api.dependencies import require_staff
from app.models import StaffAccount, get_db
from app.schemas.report_revision import (
    ReportDecisionRequest, ReportDraftRequest, ReportRevisionDto, ReportRevisionSummary,
    ReportReviewerDto, ReportSubmitRequest,
)
from app.schemas.response import ApiResponse, ok
from app.services import report_version_service as service
from app.services.report_docx import make_report_docx

router = APIRouter(prefix="/api/report-versions", tags=["report-versions"])
Db = Annotated[Session, Depends(get_db)]
Staff = Annotated[StaffAccount, Depends(require_staff)]


@router.get("/reviewers", response_model=ApiResponse[list[ReportReviewerDto]])
def reviewers(db: Db, _: Staff):
    return ok(service.list_reviewers(db))


@router.get("/assigned", response_model=ApiResponse[list[ReportRevisionSummary]])
def assigned(db: Db, staff: Staff):
    return ok(service.list_assigned_versions(db, staff))


@router.get("/task/{task_ref}", response_model=ApiResponse[list[ReportRevisionSummary]])
def list_versions(task_ref: str, db: Db, staff: Staff):
    return ok(service.list_task_versions(db, task_ref, staff))


@router.post("/task/{task_ref}", response_model=ApiResponse[ReportRevisionDto])
def create_draft(task_ref: str, body: ReportDraftRequest, db: Db, staff: Staff):
    return ok(service.create_draft(db, task_ref, staff, body))


@router.get("/{revision_id}", response_model=ApiResponse[ReportRevisionDto])
def get_version(revision_id: int, db: Db, staff: Staff):
    return ok(service.get_version(db, revision_id, staff))


@router.post("/{revision_id}/submit", response_model=ApiResponse[ReportRevisionDto])
def submit(revision_id: int, body: ReportSubmitRequest, db: Db, staff: Staff):
    return ok(service.submit_version(db, revision_id, staff, body))


@router.post("/{revision_id}/decision/{action}", response_model=ApiResponse[ReportRevisionDto])
def decide(revision_id: int, action: Literal["return", "sign"], body: ReportDecisionRequest, db: Db, staff: Staff):
    return ok(service.decide_version(db, revision_id, staff, action, body))


@router.get("/{revision_id}/word")
def word(revision_id: int, db: Db, staff: Staff):
    version = service.get_version(db, revision_id, staff)
    if version.state != "signed":
        raise service.report_error("请先签署报告", 409)
    return Response(
        make_report_docx(version),
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={
            "Content-Disposition": f'attachment; filename="CGA-{version.task_id}-v{version.version_no}.docx"',
            "Cache-Control": "private, no-store",
        },
    )
