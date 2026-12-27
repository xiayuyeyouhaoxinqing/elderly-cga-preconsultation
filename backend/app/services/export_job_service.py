"""报告导出任务服务。

P0 提供幂等创建、状态查询、行锁领取、完成/失败与失败重试；实际 PDF 生成在 B4 接入。
"""
from __future__ import annotations

from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.errors.codes import ErrorCode
from app.errors.handlers import AppError
from app.models import AssessmentReportRevision, CareTask, ProtectedFile, ReportExportJob, StaffAccount
from app.services.audit_service import record_audit
from app.services.staff_permissions import require_permission

EXPORT_TYPE_PDF = "pdf"
ALLOWED_EXPORT_TYPES = frozenset({EXPORT_TYPE_PDF})


def _now(now: datetime | None) -> datetime:
    return now or datetime.now(UTC)


def _job_no(now: datetime) -> str:
    return f"EXP-{now:%Y%m%d}-{uuid4().hex[:12].upper()}"


def build_idempotency_key(revision: AssessmentReportRevision, export_type: str) -> str:
    return f"report:{revision.id}:{export_type}:{revision.content_hash}"[:160]


def _staff_ref(staff: StaffAccount) -> tuple[int, str, str]:
    name = getattr(staff, "staff_name", None) or getattr(staff, "staff_no", "") or ""
    return int(staff.id), name[:128], (getattr(staff, "role_code", "") or "")[:64]


def _load_revision_task(db: Session, revision_id: int) -> tuple[AssessmentReportRevision, CareTask]:
    row = db.execute(
        select(AssessmentReportRevision, CareTask)
        .join(CareTask, CareTask.id == AssessmentReportRevision.task_id)
        .where(AssessmentReportRevision.id == revision_id,
               AssessmentReportRevision.deleted == 0, CareTask.deleted == 0)
    ).first()
    if row is None:
        raise AppError(ErrorCode.ERR_COMMON_002, "报告版本不存在", 404)
    return row[0], row[1]


def _assert_report_access(revision: AssessmentReportRevision, task: CareTask, staff: StaffAccount) -> None:
    """报告导出权限与既有报告访问规则一致：任务负责护士或分派审核医生。"""
    require_permission(staff, "reports:export")
    allowed = task.assigned_nurse_id == staff.id or revision.reviewer_staff_id == staff.id
    if not allowed:
        raise AppError(ErrorCode.ERR_COMMON_002, "当前账号无权操作该报告导出", 403)


def _load_job(db: Session, job_id: int, *, lock: bool = False) -> ReportExportJob:
    stmt = select(ReportExportJob).where(ReportExportJob.id == job_id, ReportExportJob.deleted == 0)
    if lock:
        stmt = stmt.with_for_update().execution_options(populate_existing=True)
    job = db.scalar(stmt)
    if job is None:
        raise AppError(ErrorCode.ERR_EXPORT_001, "导出任务不存在", 404)
    return job


def latest_export_for_revision(
    db: Session, revision_id: int, export_type: str = EXPORT_TYPE_PDF,
) -> ReportExportJob | None:
    """读取某报告版本最近一次导出任务，不做权限校验（供已鉴权的聚合层使用）。"""
    return db.scalar(
        select(ReportExportJob)
        .where(ReportExportJob.report_revision_id == revision_id,
               ReportExportJob.export_type == export_type,
               ReportExportJob.deleted == 0)
        .order_by(ReportExportJob.id.desc()).limit(1)
    )


def create_export_job(
    db: Session,
    *,
    revision_id: int,
    staff: StaffAccount,
    export_type: str = EXPORT_TYPE_PDF,
    now: datetime | None = None,
) -> ReportExportJob:
    """幂等创建导出任务：同一已签快照 + 类型返回同一任务；未签署拒绝。"""
    if export_type not in ALLOWED_EXPORT_TYPES:
        raise AppError(ErrorCode.ERR_COMMON_001, "不支持的导出类型", 422)
    revision, task = _load_revision_task(db, revision_id)
    _assert_report_access(revision, task, staff)
    if revision.state != "signed":
        raise AppError(ErrorCode.ERR_EXPORT_002, "报告尚未签署，不能导出", 409)
    key = build_idempotency_key(revision, export_type)
    existing = db.scalar(select(ReportExportJob).where(ReportExportJob.idempotency_key == key))
    if existing is not None:
        return existing
    timestamp = _now(now)
    operator_id, operator_name, operator_role = _staff_ref(staff)
    job = ReportExportJob(
        job_no=_job_no(timestamp), report_revision_id=revision.id, task_id=task.id,
        export_type=export_type, idempotency_key=key, state="pending",
        requested_by_staff_id=staff.id, attempt_count=0, max_attempts=3,
        creator=operator_name[:64] or operator_role, updator=operator_name[:64] or operator_role,
    )
    try:
        with db.begin_nested():
            db.add(job)
            db.flush()
    except IntegrityError:
        existing = db.scalar(select(ReportExportJob).where(ReportExportJob.idempotency_key == key))
        if existing is not None:
            return existing
        raise
    record_audit(
        db, operation_type="export", target_type="export_job", target_id=job.id, target_no=job.job_no,
        operator_id=operator_id, operator_name=operator_name, operator_role=operator_role,
        after_data={"report_revision_id": revision.id, "export_type": export_type, "state": "pending",
                    "content_hash": revision.content_hash},
        diff_summary="创建报告导出任务",
    )
    db.commit()
    db.refresh(job)
    return job


def get_export_job(db: Session, job_id: int, *, staff: StaffAccount) -> ReportExportJob:
    job = _load_job(db, job_id)
    revision, task = _load_revision_task(db, job.report_revision_id)
    _assert_report_access(revision, task, staff)
    return job


def get_latest_export(
    db: Session, *, revision_id: int, staff: StaffAccount, export_type: str = EXPORT_TYPE_PDF,
) -> ReportExportJob | None:
    revision, task = _load_revision_task(db, revision_id)
    _assert_report_access(revision, task, staff)
    return latest_export_for_revision(db, revision_id, export_type)


def claim_export_job(
    db: Session, job_id: int, *, now: datetime | None = None,
) -> ReportExportJob:
    """领取待执行任务：行锁、状态检查、次数上限与 attempt_count 自增。"""
    job = _load_job(db, job_id, lock=True)
    if job.state != "pending":
        raise AppError(ErrorCode.ERR_EXPORT_003, "导出任务状态不允许领取", 409)
    if job.attempt_count >= job.max_attempts:
        raise AppError(ErrorCode.ERR_EXPORT_004, "导出重试次数已用尽", 409)
    job.state = "running"
    job.attempt_count += 1
    job.started_at = _now(now)
    job.finished_at = None
    job.error_code = None
    job.error_message = None
    job.updator = "system"
    db.commit()
    db.refresh(job)
    return job


def claim_next_pending_job(
    db: Session, *, now: datetime | None = None,
) -> ReportExportJob | None:
    """后台 worker 领取下一条待执行任务（PostgreSQL 使用 SKIP LOCKED 避免并发争抢）。"""
    job = db.scalar(
        select(ReportExportJob)
        .where(ReportExportJob.deleted == 0, ReportExportJob.state == "pending",
               ReportExportJob.attempt_count < ReportExportJob.max_attempts)
        .order_by(ReportExportJob.id)
        .with_for_update(skip_locked=True)
        .limit(1)
    )
    if job is None:
        return None
    job.state = "running"
    job.attempt_count += 1
    job.started_at = _now(now)
    job.finished_at = None
    job.error_code = None
    job.error_message = None
    job.updator = "system"
    db.commit()
    db.refresh(job)
    return job


def complete_export_job(
    db: Session, job_id: int, *, file_id: int, now: datetime | None = None, commit: bool = True,
) -> ReportExportJob:
    job = _load_job(db, job_id, lock=True)
    if job.state != "running":
        raise AppError(ErrorCode.ERR_EXPORT_003, "仅执行中的导出任务可完成", 409)
    file_row = db.get(ProtectedFile, file_id)
    if file_row is None or file_row.deleted or file_row.category != "report_export":
        raise AppError(ErrorCode.ERR_FILE_001, "导出结果文件不存在或分类不符", 404)
    job.state = "succeeded"
    job.file_id = file_row.id
    job.error_code = None
    job.error_message = None
    job.finished_at = _now(now)
    job.updator = "system"
    record_audit(
        db, operation_type="export", target_type="export_job", target_id=job.id, target_no=job.job_no,
        operator_role="system", after_data={"state": "succeeded", "file_id": file_row.id},
        diff_summary="报告导出完成",
    )
    if commit:
        db.commit()
        db.refresh(job)
    return job


def fail_export_job(
    db: Session, job_id: int, *, error_code: str, error_message: str = "",
    now: datetime | None = None,
) -> ReportExportJob:
    job = _load_job(db, job_id, lock=True)
    if job.state != "running":
        raise AppError(ErrorCode.ERR_EXPORT_003, "仅执行中的导出任务可标记失败", 409)
    job.state = "failed"
    job.error_code = (error_code or "ERR_EXPORT_003")[:64]
    job.error_message = (error_message or "")[:4000]
    job.finished_at = _now(now)
    job.updator = "system"
    record_audit(
        db, operation_type="export", target_type="export_job", target_id=job.id, target_no=job.job_no,
        operator_role="system", after_data={"state": "failed", "error_code": job.error_code},
        result_status="failure", error_message=job.error_message, diff_summary="报告导出失败",
    )
    db.commit()
    db.refresh(job)
    return job


def can_retry(job: ReportExportJob) -> bool:
    return job.state == "failed" and job.attempt_count < job.max_attempts


def retry_export_job(
    db: Session, job_id: int, *, staff: StaffAccount, now: datetime | None = None,
) -> ReportExportJob:
    """失败重试复用同一任务记录，不新建行；已成功/执行中或次数用尽拒绝。"""
    job = _load_job(db, job_id, lock=True)
    revision, task = _load_revision_task(db, job.report_revision_id)
    _assert_report_access(revision, task, staff)
    if job.state != "failed":
        raise AppError(ErrorCode.ERR_EXPORT_003, "仅失败的导出任务可以重试", 409)
    if job.attempt_count >= job.max_attempts:
        raise AppError(ErrorCode.ERR_EXPORT_004, "导出重试次数已用尽", 409)
    before = {"state": job.state, "attempt_count": job.attempt_count, "error_code": job.error_code}
    job.state = "pending"
    job.error_code = None
    job.error_message = None
    job.started_at = None
    job.finished_at = None
    operator_id, operator_name, operator_role = _staff_ref(staff)
    job.updator = operator_name[:64] or operator_role
    record_audit(
        db, operation_type="retry", target_type="export_job", target_id=job.id, target_no=job.job_no,
        operator_id=operator_id, operator_name=operator_name, operator_role=operator_role,
        before_data=before, after_data={"state": "pending"}, diff_summary="重试报告导出任务",
    )
    db.commit()
    db.refresh(job)
    return job
