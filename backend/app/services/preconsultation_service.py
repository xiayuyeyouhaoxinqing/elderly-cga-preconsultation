"""预问诊版本写入、来源核对与责任职工核验。"""

from datetime import UTC, datetime
import hashlib
import json

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.errors.codes import ErrorCode
from app.errors.handlers import AppError
from app.models.patient_assistance import PatientAssistanceAuthorization
from app.models.patient_task import CareTask, Patient, PatientEncounter
from app.models.preconsultation import PreconsultationRevision
from app.models.staff_account import StaffAccount
from app.schemas.patient import OUTPATIENT_ACTIVE, OUTPATIENT_CLOSED
from app.schemas.preconsultation import (
    PreconsultationDto, PreconsultationReview, PreconsultationRevisionDto, PreconsultationWrite,
)
from app.services import assessment_consent_service

FIELD_SCOPES = {
    "chief_complaint": "history",
    "current_illness": "history",
    "medical_history": "history",
    "allergies": "medication",
    "medications": "medication",
    "care_support": "care_need",
}


def _task(
    db: Session, task_ref: str, actor: StaffAccount | tuple[Patient, PatientEncounter], *, lock: bool,
) -> CareTask:
    conditions = [CareTask.task_no == task_ref]
    if task_ref.isdigit():
        conditions.append(CareTask.id == int(task_ref))
    task = db.scalar(select(CareTask).where(or_(*conditions), CareTask.deleted == 0))
    if task is None:
        raise AppError(ErrorCode.ERR_TASK_003)
    if isinstance(actor, tuple):
        patient, encounter = actor
        if task.patient_id != patient.id or task.encounter_id != encounter.id:
            raise AppError(ErrorCode.ERR_COMMON_002, "无权访问其他就诊的预问诊记录", 403)
    elif task.assigned_nurse_id != actor.id:
        raise AppError(ErrorCode.ERR_COMMON_002, "仅责任职工可访问本任务预问诊", 403)
    encounter_query = select(PatientEncounter).where(
        PatientEncounter.id == task.encounter_id, PatientEncounter.deleted == 0,
    )
    encounter = db.scalar(
        encounter_query.with_for_update().execution_options(populate_existing=True) if lock else encounter_query
    )
    if encounter is None or encounter.encounter_status not in {OUTPATIENT_ACTIVE, OUTPATIENT_CLOSED}:
        raise AppError(ErrorCode.ERR_COMMON_003, "预问诊入口仅适用于门诊评估任务", 409)
    if lock:
        task = db.scalar(select(CareTask).where(CareTask.id == task.id).with_for_update().execution_options(
            populate_existing=True,
        ))
        if not isinstance(actor, tuple) and task.assigned_nurse_id != actor.id:
            raise AppError(ErrorCode.ERR_COMMON_002, "仅责任职工可操作本任务预问诊", 403)
        if encounter.encounter_status != OUTPATIENT_ACTIVE or task.task_status == "cancelled":
            raise AppError(ErrorCode.ERR_COMMON_003, "本次门诊已结束或任务已取消", 409)
    if isinstance(actor, tuple):
        assessment_consent_service.require_assessment_consent(db, task_ref, *actor)
    return task


def _rows(db: Session, task_id: int) -> list[PreconsultationRevision]:
    return list(db.scalars(
        select(PreconsultationRevision)
        .where(PreconsultationRevision.task_id == task_id, PreconsultationRevision.deleted == 0)
        .order_by(PreconsultationRevision.revision_no.desc())
    ).all())


def _snapshot(db: Session, task_id: int) -> PreconsultationDto:
    rows = _rows(db, task_id)
    if not rows:
        return PreconsultationDto(task_id=task_id)
    history = [
        PreconsultationRevisionDto(
            revision=row.revision_no, status=row.status, content=row.content, sources=row.sources,
            note=row.note, actor_name=row.actor_name, recorded_at=row.create_time,
        ) for row in rows
    ]
    latest = history[0]
    return PreconsultationDto(
        task_id=task_id, revision=latest.revision, status=latest.status,
        content=latest.content, sources=latest.sources, note=latest.note, history=history,
    )


def get_preconsultation(
    db: Session, task_ref: str, actor: StaffAccount | tuple[Patient, PatientEncounter],
) -> PreconsultationDto:
    return _snapshot(db, _task(db, task_ref, actor, lock=False).id)


def write_preconsultation(
    db: Session, task_ref: str,
    request: PreconsultationWrite | PreconsultationReview,
    actor: StaffAccount | tuple[Patient, PatientEncounter],
) -> PreconsultationDto:
    """在就诊与任务行锁下检查版本、请求幂等性，再追加一版。"""
    task = _task(db, task_ref, actor, lock=True)
    is_patient = isinstance(actor, tuple)
    actor_code = f"patient:{actor[0].id}" if is_patient else f"staff:{actor.id}"
    actor_name = actor[0].patient_name if is_patient else actor.staff_name
    digest = hashlib.sha256(json.dumps(
        {"actor": actor_code, "request": request.model_dump()},
        sort_keys=True, ensure_ascii=False,
    ).encode()).hexdigest()
    previous_request = db.scalar(select(PreconsultationRevision).where(
        PreconsultationRevision.task_id == task.id,
        PreconsultationRevision.request_id == request.request_id,
    ))
    if previous_request is not None:
        if previous_request.request_hash != digest:
            raise AppError(ErrorCode.ERR_COMMON_003, "请求编号已用于其他内容", 409)
        return _snapshot(db, task.id)
    rows = _rows(db, task.id)
    previous = rows[0] if rows else None
    revision = previous.revision_no if previous else 0
    if revision != request.expected_revision:
        raise AppError(ErrorCode.ERR_COMMON_003, "记录已更新，请重新读取后再保存", 409)
    content = dict(previous.content) if previous else {}
    sources = dict(previous.sources) if previous else {}
    note = None
    now = datetime.now(UTC)
    if isinstance(request, PreconsultationWrite):
        if not is_patient:
            raise AppError(ErrorCode.ERR_COMMON_002, "请由患者端录入自述", 403)
        if previous and previous.status not in {"draft", "returned"}:
            raise AppError(ErrorCode.ERR_COMMON_003, "已提交的记录需退回后才能修改", 409)
        if set(request.sources) - set(request.content):
            raise AppError(ErrorCode.ERR_COMMON_001, "来源必须对应本次填写的字段")
        assisted_fields = [
            key for key in request.content if request.sources.get(key, "patient") == "assistance"
        ]
        authorization = None
        if assisted_fields:
            authorization = db.scalar(select(PatientAssistanceAuthorization).where(
                PatientAssistanceAuthorization.patient_id == task.patient_id,
                PatientAssistanceAuthorization.encounter_id == task.encounter_id,
                PatientAssistanceAuthorization.status == "active",
                PatientAssistanceAuthorization.deleted == 0,
            ).order_by(PatientAssistanceAuthorization.id.desc()).limit(1).with_for_update())
            if authorization is None or any(
                FIELD_SCOPES[key] not in authorization.assist_scope for key in assisted_fields
            ):
                raise AppError(ErrorCode.ERR_COMMON_002, "协助授权无效或未覆盖本次填写范围", 403)
        for key, value in request.content.items():
            source = request.sources.get(key, "patient")
            content[key] = value.strip()
            sources[key] = {
                "source": source, "recorded_at": now.isoformat(),
                "authorization_id": authorization.id if source == "assistance" else None,
                "helper_name": authorization.helper_name if source == "assistance" else None,
                "helper_relation": authorization.helper_relation if source == "assistance" else None,
            }
        if request.action == "submit" and not content.get("chief_complaint"):
            raise AppError(ErrorCode.ERR_COMMON_001, "请填写本次就诊的主诉")
        status = "submitted" if request.action == "submit" else "draft"
        if previous and status == "draft":
            note = previous.note
    else:
        if is_patient:
            raise AppError(ErrorCode.ERR_COMMON_002, "仅责任职工可核验", 403)
        if previous is None or previous.status != "submitted":
            raise AppError(ErrorCode.ERR_COMMON_003, "仅可核验待核验的预问诊记录", 409)
        status = "confirmed" if request.action == "confirm" else "returned"
        note = request.note.strip() or None
        if status == "returned" and note is None:
            raise AppError(ErrorCode.ERR_COMMON_001, "请填写给患者的补充要求")
    db.add(PreconsultationRevision(
        task_id=task.id, revision_no=revision + 1, status=status, content=content, sources=sources,
        note=note, actor_name=actor_name, request_id=request.request_id, request_hash=digest,
        creator=actor_code, updator=actor_code, create_time=now, update_time=now,
    ))
    db.commit()
    return _snapshot(db, task.id)
