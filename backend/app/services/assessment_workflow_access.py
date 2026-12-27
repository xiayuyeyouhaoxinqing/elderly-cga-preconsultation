"""B7/B8 共用的任务授权、请求重放及证据归属校验。"""

import hashlib
import json
from datetime import UTC

from sqlalchemy import select

from app.errors.codes import ErrorCode
from app.errors.handlers import AppError
from app.models import (
    AssessmentAnswer, AssessmentFieldRevision, AssessmentInstance, AssessmentPathRevision,
    AssessmentReportRevision, AssessmentSubmission, PatientEncounter, ProtectedFile,
)
from app.schemas.assessment_workflow import EvidenceFile
from app.schemas.tool_execution import OperatorSnapshot
from app.services import questionnaire_service as questionnaire
from app.services import file_storage_service
from app.services.audit_service import record_audit
from app.services.staff_permissions import require_permission
from app.services.standard_tool_identity import identify_standard


def aware(value):
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def workflow_task(db, task_ref, staff, *, permission="care:access", for_update=False):
    require_permission(staff, permission)
    task = questionnaire._resolve_task(db, str(task_ref))
    if for_update:
        # 与正式采集及报告签署统一为就诊→任务。
        # 复评建批还会插入引用就诊的子任务；若先持有父任务再等待就诊外键锁，
        # 会与先持有就诊锁的原任务采集形成真实PG死锁。
        # 这里只统一行锁顺序。既有随访管理不等同患者再次采集，不能顺带
        # 套用问卷入口的“就诊仍在进行”校验，改变已经结束就诊的管理范围。
        encounter_id = db.scalar(select(PatientEncounter.id).where(
            PatientEncounter.id == task.encounter_id).with_for_update())
        if encounter_id is None:
            raise AppError(ErrorCode.ERR_COMMON_001, "任务就诊记录不存在", 404)
        task = questionnaire._resolve_task(db, str(task_ref), for_update=True)
    if staff.role_code == "doctor" and task.assigned_nurse_id != staff.id:
        reviewer = db.scalar(
            select(AssessmentReportRevision.reviewer_staff_id)
            .where(AssessmentReportRevision.task_id == task.id, AssessmentReportRevision.deleted == 0)
            .order_by(AssessmentReportRevision.version_no.desc()).limit(1)
        )
        if reviewer != staff.id:
            raise AppError(ErrorCode.ERR_COMMON_002, "当前医生未被分派审核此任务", 403)
    else:
        questionnaire._assert_task_access(task, staff_id=staff.id)
    return task


def writable_task(task):
    if task.task_status == "cancelled":
        raise AppError(ErrorCode.ERR_COMMON_003, "已取消的任务不能写入", 409)


def operator_for(staff):
    return OperatorSnapshot(staff_id=staff.id, staff_no=staff.staff_no, staff_name=staff.staff_name)


def digest(value):
    try:
        raw = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
    except ValueError as exc:
        raise AppError(ErrorCode.ERR_COMMON_001, "内容包含无效数值", 422) from exc
    return hashlib.sha256(raw.encode()).hexdigest()


def replay_request(db, model, task_id, staff, client_key, payload):
    request_key = f"{staff.id}:{client_key}"
    request_hash = digest(payload)
    previous = db.scalar(select(model).where(model.task_id == task_id, model.request_key == request_key))
    if previous is not None and previous.request_hash != request_hash:
        raise AppError(ErrorCode.ERR_COMMON_003, "请求键已用于其他内容", 409)
    return previous, {"request_key": request_key, "request_hash": request_hash}


def check_version(expected, current):
    if expected != current:
        raise AppError(ErrorCode.ERR_COMMON_003, "版本已更新，请刷新后重试", 409)


def workflow_audit(db, staff, operation, target_type, row, **summary):
    db.flush()
    record_audit(
        db, operation_type=operation, target_type=target_type, target_id=row.id,
        operator_id=staff.id, operator_name=staff.staff_name, operator_role=staff.role_code,
        after_data=summary,
    )


def bound_tools(db, task_id):
    return {
        f"cga_{code}"
        for _, _, version in questionnaire._load_instance_rows(db, task_id)
        if (code := identify_standard(version.scale_snapshot or {}))
    }


def is_field_file(record, task):
    return (
        record is not None and record.deleted == 0 and record.category == "field_evidence"
        and record.access_scope == "task" and record.task_id == task.id and record.patient_id == task.patient_id
    )


def file_dto(record):
    return EvidenceFile(
        id=record.id, file_no=record.file_no, original_name=record.original_name,
        media_type=record.media_type, byte_size=record.byte_size, sha256=record.sha256,
        category=record.category, created_at=aware(record.create_time),
    )


def validate_evidence(db, task, refs):
    seen = set()
    for ref in refs:
        key = (ref.kind, ref.id)
        if key in seen:
            raise AppError(ErrorCode.ERR_COMMON_001, "证据引用重复", 422)
        seen.add(key)
        if ref.kind == "protected_file":
            record = db.get(ProtectedFile, ref.id)
            valid = is_field_file(record, task)
            if valid:
                file_storage_service.read_bytes(record)
        elif ref.kind in {"screening_record", "field_record"}:
            model = AssessmentPathRevision if ref.kind == "screening_record" else AssessmentFieldRevision
            record = db.get(model, ref.id)
            valid = record is not None and record.task_id == task.id and record.deleted == 0
            if valid and ref.kind == "screening_record":
                valid = record.screening_revision_id is None
        else:
            query = (
                select(AssessmentInstance.id).join(
                    AssessmentSubmission, AssessmentSubmission.assessment_instance_id == AssessmentInstance.id,
                )
                .where(
                    AssessmentInstance.task_id == task.id, AssessmentInstance.patient_id == task.patient_id,
                    AssessmentInstance.encounter_id == task.encounter_id, AssessmentInstance.deleted == 0,
                    AssessmentSubmission.deleted == 0,
                )
            )
            if ref.kind == "assessment_answer":
                query = query.join(AssessmentAnswer, AssessmentAnswer.submission_id == AssessmentSubmission.id)
                query = query.where(AssessmentAnswer.id == ref.id, AssessmentAnswer.deleted == 0)
            else:
                query = query.where(AssessmentSubmission.id == ref.id)
            valid = db.scalar(query) is not None
        if not valid:
            raise AppError(ErrorCode.ERR_COMMON_002, "证据不存在或不属于当前任务", 403)
