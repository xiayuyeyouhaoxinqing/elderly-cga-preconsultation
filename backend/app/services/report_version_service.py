"""冻结报告数据，约束医生分派与系统内签署。"""
from datetime import UTC, datetime
from hashlib import sha256
import json
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors.codes import ErrorCode
from app.errors.handlers import AppError
from app.models import AssessmentReportRevision, CareTask, PatientEncounter, StaffAccount
from app.schemas.report_revision import (
    ReportDecisionRequest,
    ReportDraftRequest,
    ReportRevisionDto,
    ReportRevisionSummary,
    ReportReviewerDto,
    ReportSubmitRequest,
)
from app.schemas.assessment_report import AssessmentReportDto
from app.services.assessment_report_service import _load_task, build_report
from app.services.staff_permissions import require_permission


def report_error(message: str, status: int = 409) -> AppError:
    return AppError(ErrorCode.ERR_COMMON_002, message, status)


def snapshot_hash(snapshot: dict) -> str:
    encoded = json.dumps(snapshot, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return sha256(encoded.encode("utf-8")).hexdigest()


def enforce_reviewer(version: AssessmentReportRevision, staff: StaffAccount) -> None:
    require_permission(staff, "reports:sign")
    if version.reviewer_staff_id != staff.id:
        raise report_error("报告未分派给当前医生", 403)


def _responsible(task: CareTask, staff: StaffAccount) -> None:
    if task.assigned_nurse_id != staff.id:
        raise report_error("当前任务不属于登录职工", 403)


def _lock_task(db: Session, task: CareTask) -> CareTask:
    # 与问卷提交和临床核验保持就诊、任务的加锁顺序。
    db.execute(select(PatientEncounter.id).where(PatientEncounter.id == task.encounter_id).with_for_update())
    locked = db.scalar(
        select(CareTask).where(CareTask.id == task.id, CareTask.deleted == 0)
        .with_for_update().execution_options(populate_existing=True)
    )
    if locked is None:
        raise report_error("评估任务不存在", 404)
    return locked


def _latest(db: Session, task_id: int) -> AssessmentReportRevision | None:
    return db.scalar(
        select(AssessmentReportRevision)
        .where(AssessmentReportRevision.task_id == task_id, AssessmentReportRevision.deleted == 0)
        .order_by(AssessmentReportRevision.version_no.desc()).limit(1)
    )


def _version_task(db: Session, revision_id: int) -> tuple[AssessmentReportRevision, CareTask]:
    row = db.execute(
        select(AssessmentReportRevision, CareTask)
        .join(CareTask, CareTask.id == AssessmentReportRevision.task_id)
        .where(AssessmentReportRevision.id == revision_id,
               AssessmentReportRevision.deleted == 0, CareTask.deleted == 0)
    ).first()
    if row is None:
        raise report_error("报告版本不存在", 404)
    return row[0], row[1]


def _summary(version: AssessmentReportRevision) -> ReportRevisionSummary:
    report = version.report_snapshot["report"]
    signed = version.state == "signed"
    return ReportRevisionSummary(
        id=version.id, task_id=version.task_id, report_no=f"{report['task_no']}-CGA",
        version_no=version.version_no, previous_revision_id=version.previous_revision_id,
        patient_name=report["patient"].get("patient_name"), state=version.state,
        created_at=version.create_time.astimezone(UTC),
        reviewer_staff_id=version.reviewer_staff_id, signed_staff_no=version.signed_staff_no,
        signed_staff_name=version.signed_staff_name,
        signed_at=version.decided_at.astimezone(UTC) if signed and version.decided_at else None,
    )


def _dto(version: AssessmentReportRevision) -> ReportRevisionDto:
    return ReportRevisionDto(
        **_summary(version).model_dump(), content_hash=version.content_hash,
        limitations=version.report_snapshot["limitations"],
        revision_reason=version.report_snapshot["revision_reason"], decision_note=version.decision_note,
        decided_at=version.decided_at.astimezone(UTC) if version.decided_at else None,
        report=version.report_snapshot["report"],
    )


def list_reviewers(db: Session) -> list[ReportReviewerDto]:
    return [
        ReportReviewerDto(id=row.id, staff_name=row.staff_name, staff_no=row.staff_no, department_name=row.department_name)
        for row in db.scalars(select(StaffAccount).where(
            StaffAccount.role_code == "doctor", StaffAccount.account_status == "启用", StaffAccount.deleted == 0,
        ).order_by(StaffAccount.staff_no))
    ]


def list_task_versions(db: Session, task_ref: str, staff: StaffAccount) -> list[ReportRevisionSummary]:
    task = _load_task(db, task_ref, staff.id)
    _responsible(task, staff)
    rows = db.scalars(select(AssessmentReportRevision).where(
        AssessmentReportRevision.task_id == task.id, AssessmentReportRevision.deleted == 0,
    ).order_by(AssessmentReportRevision.version_no.desc()))
    return [_summary(row) for row in rows]


def list_assigned_versions(db: Session, staff: StaffAccount) -> list[ReportRevisionSummary]:
    require_permission(staff, "reports:sign")
    rows = db.scalars(select(AssessmentReportRevision).join(CareTask).where(
        AssessmentReportRevision.reviewer_staff_id == staff.id,
        AssessmentReportRevision.deleted == 0, CareTask.deleted == 0,
    ).order_by(AssessmentReportRevision.id.desc()))
    return [_summary(row) for row in rows]


def get_version(db: Session, revision_id: int, staff: StaffAccount) -> ReportRevisionDto:
    version, task = _version_task(db, revision_id)
    if task.assigned_nurse_id != staff.id:
        enforce_reviewer(version, staff)
    return _dto(version)


def create_draft(db: Session, task_ref: str, staff: StaffAccount, body: ReportDraftRequest) -> ReportRevisionDto:
    task = _lock_task(db, _load_task(db, task_ref, staff.id))
    _responsible(task, staff)
    latest = _latest(db, task.id)
    if body.expected_previous_id != (latest.id if latest else None):
        raise report_error("报告版本已更新，请刷新后重试")
    if latest is not None and latest.state == "pending_review":
        raise report_error("当前报告正在审核，请等待医生处理")
    if latest is not None and not body.revision_reason:
        raise report_error("新建报告版本需要填写修订原因", 422)
    snapshot = {
        "report": build_report(db, str(task.id), staff_id=staff.id).model_dump(mode="json"),
        "limitations": body.limitations,
        "revision_reason": body.revision_reason,
    }
    version = AssessmentReportRevision(
        task_id=task.id, version_no=latest.version_no + 1 if latest else 1,
        previous_revision_id=latest.id if latest else None, report_snapshot=snapshot,
        content_hash=snapshot_hash(snapshot), created_by_staff_id=staff.id, state="draft", creator=staff.staff_no,
    )
    db.add(version)
    db.commit()
    return _dto(version)


def _lock_version(db: Session, revision_id: int) -> tuple[AssessmentReportRevision, CareTask]:
    _, task = _version_task(db, revision_id)
    task = _lock_task(db, task)
    version = db.scalar(select(AssessmentReportRevision).where(
        AssessmentReportRevision.id == revision_id, AssessmentReportRevision.deleted == 0,
    ).with_for_update().execution_options(populate_existing=True))
    if version is None:
        raise report_error("报告版本不存在", 404)
    return version, task


def _check_hash(version: AssessmentReportRevision, expected: str) -> None:
    if version.content_hash != expected or snapshot_hash(version.report_snapshot) != expected:
        raise report_error("报告内容已变化，请重新核对报告")


def submit_version(db: Session, revision_id: int, staff: StaffAccount, body: ReportSubmitRequest) -> ReportRevisionDto:
    version, task = _lock_version(db, revision_id)
    _responsible(task, staff)
    _check_hash(version, body.expected_hash)
    if version.state != "draft" or _latest(db, task.id).id != version.id:
        raise report_error("仅当前草稿可提交，请刷新报告")
    reviewer = db.get(StaffAccount, body.reviewer_id)
    if reviewer is None or reviewer.deleted or reviewer.account_status != "启用" or reviewer.role_code != "doctor":
        raise report_error("请选择可用的审核医生", 422)
    version.reviewer_staff_id = reviewer.id
    version.state = "pending_review"
    version.submitted_at = datetime.now(UTC)
    version.updator = staff.staff_no
    db.commit()
    return _dto(version)


def decide_version(
    db: Session, revision_id: int, staff: StaffAccount,
    action: Literal["return", "sign"], body: ReportDecisionRequest,
) -> ReportRevisionDto:
    version, task = _lock_version(db, revision_id)
    enforce_reviewer(version, staff)
    _check_hash(version, body.expected_hash)
    if action == "sign" and body.confirmed and version.state == "signed" and version.decision_note == body.note:
        return _dto(version)
    if version.state != "pending_review":
        raise report_error("这份报告已处理，请刷新列表")
    if action == "sign":
        if not body.confirmed:
            raise report_error("请核对并确认本报告后再签署", 422)
        report = AssessmentReportDto.model_validate(version.report_snapshot["report"])
        current = build_report(db, str(task.id), staff_id=task.assigned_nurse_id)
        if report.model_dump(exclude={"generated_at"}) != current.model_dump(exclude={"generated_at"}):
            raise report_error("评估数据已更新，请退回并生成新报告版本")
        if not any(scale.answered_count for scale in report.scales):
            raise report_error("尚无评估结果，完成采集后再生成报告", 422)
        if (report.status != "confirmed" or report.overall_stat.unanswered_count) and not version.report_snapshot["limitations"]:
            raise report_error("尚未完成复核或存在未采集项目，请先记录数据限制", 422)
        version.signed_staff_no = staff.staff_no
        version.signed_staff_name = staff.staff_name
        version.state = "signed"
    else:
        version.state = "returned"
    version.decision_note = body.note
    version.decided_at = datetime.now(UTC)
    version.updator = staff.staff_no
    db.commit()
    return _dto(version)
