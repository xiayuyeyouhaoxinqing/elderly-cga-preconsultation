"""固定快照 PDF 生成、归档索引与受保护下载。"""

import logging
from datetime import UTC, datetime
from hashlib import sha256

from sqlalchemy import or_, select
from sqlalchemy.orm import aliased

from app.errors.codes import ErrorCode
from app.errors.handlers import AppError
from app.models import AssessmentReportRevision as Revision, CareTask, ProtectedFile, ReportExportJob
from app.services import export_job_service as jobs, file_storage_service as files, report_version_service as reports
from app.services.audit_service import record_audit
from app.services.report_pdf import make_report_pdf
from app.services.staff_permissions import require_permission

logger = logging.getLogger(__name__)


def _protected_file(db, job):
    row = db.get(ProtectedFile, job.file_id) if job.file_id else None
    task = db.get(CareTask, job.task_id)
    if (
        row and not row.deleted and row.category == "report_export" and row.access_scope == "task"
        and row.task_id == job.task_id and row.patient_id == task.patient_id and row.media_type == "application/pdf"
    ):
        return row
    return None


def job_dto(db, job):
    file = _protected_file(db, job) if job.state == "succeeded" else None
    return {
        "id": job.id, "job_no": job.job_no, "report_revision_id": job.report_revision_id, "task_id": job.task_id,
        "export_type": job.export_type, "state": job.state, "attempt_count": job.attempt_count,
        "max_attempts": job.max_attempts, "error_code": job.error_code, "error_message": job.error_message,
        "requested_by_staff_id": job.requested_by_staff_id, "created_at": job.create_time,
        "started_at": job.started_at, "finished_at": job.finished_at,
        "file": ({key: getattr(file, key) for key in ("file_no", "original_name", "media_type", "byte_size", "sha256")}
                 if file else None),
        "capabilities": {"can_download": file is not None, "can_retry": jobs.can_retry(job)},
    }


def _generate(db, job_id):
    job = db.scalar(
        select(ReportExportJob).where(ReportExportJob.id == job_id, ReportExportJob.deleted == 0)
        .with_for_update(skip_locked=True).execution_options(populate_existing=True),
    )
    if not job or job.state != "pending":
        return db.get(ReportExportJob, job_id)
    if job.attempt_count >= job.max_attempts:
        raise AppError(ErrorCode.ERR_EXPORT_004)
    job.state = "running"
    job.attempt_count += 1
    job.started_at = datetime.now(UTC)
    file = None
    try:
        with db.begin_nested():
            revision, task = jobs._load_revision_task(db, job.report_revision_id)
            if (revision.state != "signed" or jobs.build_idempotency_key(revision, "pdf") != job.idempotency_key):
                raise AppError(ErrorCode.ERR_EXPORT_002)
            reports._check_hash(revision, revision.content_hash)
            pdf = make_report_pdf(reports._dto(revision))
            file = files.save_bytes(
                db, data=pdf, filename=f"CGA-{task.id}-v{revision.version_no}.pdf", media_type="application/pdf",
                category="report_export", uploader_type="system", task_id=task.id, patient_id=task.patient_id,
                access_scope="task",
            )
            jobs.complete_export_job(db, job.id, file_id=file.id, commit=False)
    except Exception as exc:
        if file is not None:
            files.discard_uncommitted_file(file)
        logger.warning("PDF export job %s failed (%s)", job_id, type(exc).__name__)
        return jobs.fail_export_job(
            db, job_id, error_code="ERR_EXPORT_003", error_message="PDF 生成失败，请检查服务端字体或存储配置后重试",
        )
    db.commit()
    return job


def create(db, revision_id, staff):
    job = jobs.create_export_job(db, revision_id=revision_id, staff=staff)
    return job_dto(db, _generate(db, job.id))


def retry(db, job_id, staff):
    job = jobs.retry_export_job(db, job_id, staff=staff)
    return job_dto(db, _generate(db, job.id))


def download(db, job_id, staff):
    job = jobs.get_export_job(db, job_id, staff=staff)
    if job.state != "succeeded":
        raise AppError(ErrorCode.ERR_EXPORT_003, "PDF 尚不可下载", 409)
    row = _protected_file(db, job)
    if row is None:
        raise AppError(ErrorCode.ERR_FILE_001)
    data = files.read_bytes(row)
    if len(data) != row.byte_size or sha256(data).hexdigest() != row.sha256:
        raise AppError(ErrorCode.ERR_FILE_001, "归档文件完整性校验失败", 404)
    record_audit(
        db, operation_type="download", target_type="export_job", target_id=job.id,
        operator_id=staff.id, operator_name=staff.staff_name, operator_role=staff.role_code,
        after_data={"file_id": row.id},
    )
    db.commit()
    return row.original_name, data


def archives(db, staff, *, keyword, patient_id, state, limit, cursor):
    require_permission(staff, "reports:export")
    visible = aliased(Revision)
    signed = aliased(Revision)

    def scoped(model):
        return or_(CareTask.assigned_nurse_id == staff.id, model.reviewer_staff_id == staff.id)

    latest_id = (
        select(visible.id).where(visible.task_id == CareTask.id, visible.deleted == 0, scoped(visible))
        .order_by(visible.version_no.desc()).limit(1).correlate(CareTask).scalar_subquery()
    )
    signed_id = (
        select(signed.id).where(signed.task_id == CareTask.id, signed.deleted == 0,
                               signed.state == "signed", scoped(signed))
        .order_by(signed.version_no.desc()).limit(1).correlate(CareTask).scalar_subquery()
    )
    query = select(Revision, CareTask, signed_id.label("signed_id")).join(CareTask, CareTask.id == Revision.task_id)
    query = query.where(CareTask.deleted == 0, Revision.id == latest_id)
    if state == "signed":
        query = query.where(signed_id.is_not(None))
    if keyword:
        source_name = Revision.report_snapshot["report"]["patient"]["patient_name"].astext
        query = query.where(or_(source_name.icontains(keyword, autoescape=True),
                                CareTask.task_no.icontains(keyword, autoescape=True),
                                (CareTask.task_no + "-CGA").icontains(keyword, autoescape=True)))
    if patient_id is not None:
        query = query.where(CareTask.patient_id == patient_id)
    if cursor is not None:
        query = query.where(Revision.id < cursor)
    rows = []
    for revision, task, identifier in db.execute(query.order_by(Revision.id.desc()).limit(limit)):
        latest = reports._summary(revision)
        frozen = reports._summary(db.get(Revision, identifier)) if identifier else None
        job = jobs.latest_export_for_revision(db, identifier) if identifier else None
        rows.append({
            "report_no": latest.report_no, "task_id": task.id, "task_no": task.task_no,
            "patient_id": task.patient_id, "patient_name": latest.patient_name,
            "latest_revision_id": revision.id, "latest_version_no": revision.version_no, "latest_state": revision.state,
            "signed_revision_id": frozen.id if frozen else None, "signed_version_no": frozen.version_no if frozen else None,
            "signed_at": frozen.signed_at if frozen else None,
            "export": {"job_id": job.id if job else None, "state": job.state if job else "none",
                       "error_code": job.error_code if job else None, "can_retry": jobs.can_retry(job) if job else False},
            "capabilities": {"can_view_history": task.assigned_nurse_id == staff.id, "can_download_word": frozen is not None,
                             "can_export_pdf": frozen is not None},
            "updated_at": revision.update_time,
        })
    return rows
