"""归档查询和固定报告 PDF 接口。"""
from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, Query, Response

from app.api.dependencies import DbSession, require_staff
from app.models import StaffAccount
from app.schemas.response import ok
from app.schemas.tool_execution import StrictModel
from app.services import export_job_service as jobs, report_archive_service as archive

router = APIRouter(prefix="/api", tags=["report-archive"])
Staff = Annotated[StaffAccount, Depends(require_staff)]


class ExportRequest(StrictModel):
    export_type: Literal["pdf"] = "pdf"


@router.get("/report-archives")
def list_archives(
    db: DbSession, staff: Staff, keyword: Annotated[str, Query(max_length=128)] = "",
    patient_id: Annotated[int | None, Query(gt=0)] = None, state: Literal["signed", "all"] = "signed",
    limit: Annotated[int, Query(ge=1, le=200)] = 50, cursor: Annotated[int | None, Query(gt=0)] = None,
):
    return ok(archive.archives(db, staff, keyword=keyword.strip(), patient_id=patient_id,
                               state=state, limit=limit, cursor=cursor))


@router.get("/report-versions/{revision_id}/exports/latest")
def latest_export(revision_id: int, db: DbSession, staff: Staff):
    job = jobs.get_latest_export(db, revision_id=revision_id, staff=staff)
    return ok(archive.job_dto(db, job) if job else None)


@router.post("/report-versions/{revision_id}/exports")
def create_export(revision_id: int, request: ExportRequest, db: DbSession, staff: Staff):
    return ok(archive.create(db, revision_id, staff))


@router.get("/export-jobs/{job_id}")
def export_detail(job_id: int, db: DbSession, staff: Staff):
    return ok(archive.job_dto(db, jobs.get_export_job(db, job_id, staff=staff)))


@router.post("/export-jobs/{job_id}/retry")
def retry_export(job_id: int, db: DbSession, staff: Staff):
    return ok(archive.retry(db, job_id, staff))


@router.get("/export-jobs/{job_id}/download")
def download_pdf(job_id: int, db: DbSession, staff: Staff):
    name, data = archive.download(db, job_id, staff)
    return Response(data, media_type="application/pdf", headers={
        "Content-Disposition": f"attachment; filename*=UTF-8''{quote(name, safe='')}",
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    })
