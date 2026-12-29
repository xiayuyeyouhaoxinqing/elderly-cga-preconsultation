"""门诊问卷同任务的候选采集、持久化作业状态和人工接管。"""
import logging
from datetime import UTC, datetime, timedelta
from decimal import Decimal, InvalidOperation
from uuid import uuid4

from sqlalchemy import select

from app.configs.app_config import get_app_config
from app.errors.codes import ErrorCode
from app.errors.handlers import AppError
from app.models import AssessmentAnswer, AssessmentQuestion, AssessmentScale, AssessmentSubmission, CareTask, Patient, PatientEncounter
from app.models import base as model_base
from app.models.interaction import InteractionEvent, InteractionMessage, InteractionSession
from app.schemas.patient import OUTPATIENT_ACTIVE
from app.services import assessment_workflow_access as access, questionnaire_service as questions
from app.services.assessment_consent_service import require_assessment_consent
from app.services.audit_service import record_audit
from app.services.intervention_plan_service import followup_task
from app.services.standard_collection_policy import collection_spec

SESSION_TYPE = "outpatient_ai"
WORK_TYPE = "outpatient_ai_work"
SETUP_TYPE = "outpatient_ai_setup"
MAX_ATTEMPTS = 3
WORK_TIMEOUT = timedelta(minutes=10)
logger = logging.getLogger(__name__)


def _task(db, task_ref, patient, encounter, *, lock=False):
    task = questions._resolve_task(db, task_ref, for_update=lock)
    if task.patient_id != patient.id or task.encounter_id != encounter.id:
        raise AppError(ErrorCode.ERR_COMMON_002, "当前患者无权访问此任务", 403)
    return task


def _session(db, task_id):
    return db.scalar(select(InteractionSession).where(
        InteractionSession.task_id == task_id, InteractionSession.interaction_type == SESSION_TYPE,
        InteractionSession.deleted == 0,
    ))


def _works(db, session):
    if session is None:
        return []
    return list(db.scalars(select(InteractionEvent).where(
        InteractionEvent.interaction_session_id == session.id,
        InteractionEvent.event_type == WORK_TYPE, InteractionEvent.deleted == 0,
    ).order_by(InteractionEvent.id.desc())))


def _expired(row):
    return row.handled_status in {"queued", "running"} and access.aware(row.update_time) + WORK_TIMEOUT < datetime.now(UTC)


def _latest_answer_id(db, session):
    return db.scalar(select(InteractionMessage.id).where(
        InteractionMessage.interaction_session_id == session.id, InteractionMessage.role_type == "患者",
        InteractionMessage.deleted == 0,
    ).order_by(InteractionMessage.turn_no.desc(), InteractionMessage.id.desc()).limit(1))


def _snapshot(db, task, session, encounter):
    work = _works(db, session)
    latest_answer = _latest_answer_id(db, session) if work else None
    enabled = get_app_config().outpatient_ai_enabled and encounter.encounter_status == OUTPATIENT_ACTIVE
    can_collect = enabled and task.collection_mode == "traditional_form" and task.task_status in {"pending", "in_progress"}
    return {
        "enabled": enabled, "can_start": can_collect and session is None and bool(_versions(db, task)),
        "session_no": session.session_no if session else None,
        "state": session.session_status if session else "not_started",
        "handoff_required": bool(session and session.handoff_required),
        "work": [{
            "id": item.id, "agent": item.event_payload["agent"], "attempt_count": item.event_payload["attempt"],
            "state": "failed" if _expired(item) else item.handled_status,
            "error_code": "AI_WORK_TIMEOUT" if _expired(item) else item.event_payload.get("error_code"),
            "can_retry": can_collect and not session.handoff_required and session.session_status in {"pending", "active"}
            and item.event_payload["attempt"] < MAX_ATTEMPTS and item.message_id == latest_answer
            and (item.handled_status == "failed" or _expired(item)),
        } for item in work[:30]],
    }


def _versions(db, task):
    versions = {}
    for _, scale, version in questions._load_instance_rows(db, task.id):
        spec = collection_spec(version.scale_snapshot or {})
        if spec and spec["collector"] == "patient":
            versions[scale.scale_code] = version.id
    return versions


def bound_versions(db, session):
    setup = db.scalar(select(InteractionEvent).where(
        InteractionEvent.interaction_session_id == session.id, InteractionEvent.event_type == SETUP_TYPE,
        InteractionEvent.deleted == 0,
    ))
    return setup.event_payload["versions"] if setup else {}


def patient_status(db, task_ref, patient, encounter):
    task = _task(db, task_ref, patient, encounter)
    return _snapshot(db, task, _session(db, task.id), encounter)


def _can_continue(task, encounter, session=None):
    if (not get_app_config().outpatient_ai_enabled or encounter.encounter_status != OUTPATIENT_ACTIVE
            or task.deleted or encounter.deleted or task.collection_mode != "traditional_form"
            or task.task_status not in {"pending", "in_progress"}
            or (session and (session.handoff_required or session.session_status not in {"pending", "active"}))):
        raise AppError(ErrorCode.ERR_COMMON_003, "当前任务可以继续使用传统问卷或人工采集", 409)


def verify_patient_write(db, task, session, patient, encounter):
    if encounter.id != session.encounter_id or patient.id != session.patient_id:
        raise AppError(ErrorCode.ERR_COMMON_002, "当前患者无权访问此会话", 403)
    _can_continue(task, encounter, session)
    require_assessment_consent(db, str(task.id), patient, encounter)


def verify_dialog_access(db, session_no, actor):
    session = db.scalar(select(InteractionSession).where(
        InteractionSession.session_no == session_no, InteractionSession.deleted == 0,
    ))
    if session is None:
        raise AppError(ErrorCode.ERR_DIALOG_001)
    if isinstance(actor, tuple):
        patient, encounter = actor
        if (session.patient_id != patient.id or (session.interaction_type == SESSION_TYPE
                and session.encounter_id != encounter.id)
                or (encounter.encounter_status == OUTPATIENT_ACTIVE and session.interaction_type != SESSION_TYPE)):
            raise AppError(ErrorCode.ERR_DIALOG_004, "当前患者无权访问此会话", 403)
    elif session.interaction_type == SESSION_TYPE:
        followup_task(db, session.task_id, actor)
    return session


def verify_turn_available(db, session):
    if any(row.event_payload["agent"] == "extraction" and row.handled_status in {"queued", "running"}
           and not _expired(row) for row in _works(db, session)):
        raise AppError(ErrorCode.ERR_DIALOG_003, "正在处理上一条回答，请稍候", 409)

def start(db, task_ref, patient, encounter):
    task = _task(db, task_ref, patient, encounter, lock=True)
    session = _session(db, task.id)
    if session is not None:
        return _snapshot(db, task, session, encounter)
    _can_continue(task, encounter)
    require_assessment_consent(db, str(task.id), patient, encounter)
    versions = _versions(db, task)
    if not versions:
        raise AppError(ErrorCode.ERR_COMMON_003, "当前任务没有可对话采集的标准工具", 409)
    session = InteractionSession(
        session_no=f"OA-{uuid4().hex}", task_id=task.id, patient_id=patient.id, encounter_id=encounter.id,
        participant_type="patient", interaction_type=SESSION_TYPE, channel_type="text",
        session_status="pending", started_at=datetime.now(UTC),
    )
    db.add(session)
    db.flush()
    db.add(InteractionEvent(interaction_session_id=session.id, event_type=SETUP_TYPE,
                            event_payload={"versions": versions}, handled_status="completed"))
    dispatch(db, session, None, agents=("schedule", "dialog"))
    return _snapshot(db, task, session, encounter)


def _enqueue(session_no, row):
    from app.celery_app.tasks import outpatient_ai_worker

    agent = row.event_payload["agent"]
    outpatient_ai_worker.apply_async(args=(session_no, row.id, row.event_payload["attempt"]),
                                     queue=f"{agent}_queue", routing_key=agent)


def dispatch(db, session, message, *, agents=("dialog", "schedule", "extraction")):
    """在业务锁内持久化唯一作业。任务投递失败保留为可重试记录。"""
    task = db.scalar(select(CareTask).where(CareTask.id == session.task_id).with_for_update())
    db.refresh(session)
    _can_continue(task, db.get(PatientEncounter, task.encounter_id), session)
    rows = []
    for agent in agents:
        key = f"outpatient-ai:{agent}:{message.message_no if message else 'opening'}"
        existing = db.scalar(select(InteractionEvent.id).where(
            InteractionEvent.interaction_session_id == session.id, InteractionEvent.source_invocation_id == key,
        ))
        if existing is None:
            row = InteractionEvent(
                interaction_session_id=session.id, message_id=message.id if message else None,
                source_invocation_id=key, event_type=WORK_TYPE, handled_status="queued",
                event_payload={"agent": agent, "attempt": 1},
            )
            db.add(row)
            rows.append(row)
    db.commit()
    for row in rows:
        _deliver(db, session, row)


def _deliver(db, session, row):
    try:
        _enqueue(session.session_no, row)
    except Exception:
        db.refresh(row, with_for_update=True)
        if row.handled_status == "queued":
            row.event_payload = {**row.event_payload, "error_code": "AI_QUEUE_UNAVAILABLE"}
            row.handled_status = "failed"
            db.commit()


def retry(db, task_ref, patient, encounter, work_id, request_key):
    task = _task(db, task_ref, patient, encounter, lock=True)
    session = _session(db, task.id)
    row = db.get(InteractionEvent, work_id, with_for_update=True)
    if session is None or row is None or row.interaction_session_id != session.id or row.event_type != WORK_TYPE:
        raise AppError(ErrorCode.ERR_COMMON_001, "找不到门诊 AI 作业", 404)
    keys = row.event_payload.get("retry_keys", [])
    if request_key in keys:
        return _snapshot(db, task, session, encounter)
    verify_patient_write(db, task, session, patient, encounter)
    if (row.event_payload["attempt"] >= MAX_ATTEMPTS or row.message_id != _latest_answer_id(db, session)
            or (row.handled_status != "failed" and not _expired(row))):
        raise AppError(ErrorCode.ERR_COMMON_003, "作业当前不可重试", 409)
    row.event_payload = dict(agent=row.event_payload["agent"], attempt=row.event_payload["attempt"] + 1,
                             retry_keys=[*keys, request_key])
    row.handled_status = "queued"
    row.handled_at = None
    record_audit(db, operation_type="retry", target_type="outpatient_ai", target_id=session.id,
                 operator_id=patient.id, operator_role="patient",
                 after_data={"work_id": row.id, "attempt": row.event_payload["attempt"]})
    db.commit()
    _deliver(db, session, row)
    return _snapshot(db, task, session, encounter)


def handoff(db, task_ref, actor, encounter=None):
    if encounter is not None:
        task = _task(db, task_ref, actor, encounter, lock=True)
    else:
        task = followup_task(db, task_ref, actor, permission="field:record", for_update=True)
        encounter = db.get(PatientEncounter, task.encounter_id)
    session = _session(db, task.id)
    if session is None:
        raise AppError(ErrorCode.ERR_DIALOG_001)
    if session.session_status != "closed" and not session.handoff_required:
        session.handoff_required = True
        session.handoff_reason = "门诊 AI 已转人工采集"
        session.session_status = "closed"
        session.ended_at = datetime.now(UTC)
        task.need_manual_intervention = True
        task.intervention_reason = task.intervention_reason or session.handoff_reason
        for work in _works(db, session):
            if work.handled_status == "queued":
                work.handled_status = "cancelled"
        record_audit(db, operation_type="handoff", target_type="outpatient_ai", target_id=session.id,
                     operator_id=actor.id, operator_role=getattr(actor, "role_code", "patient"),
                     after_data={"task_id": task.id})
        from app.schemas.interaction_tools import HandoffRequest
        from app.services import tool_interaction_service as tools

        definition = tools._new_handoff_result(HandoffRequest(
            reason=session.handoff_reason, requested_action="other",
        ))
        event = tools._handoff_event(task=task, session=session, patient=db.get(Patient, task.patient_id),
                                     encounter=encounter, result=definition, message_no=None)
        db.add(InteractionEvent(interaction_session_id=session.id, event_type=event.event_type.value,
                                handled_status="pending", event_payload=event.model_dump(mode="json"),
                                source_invocation_id="outpatient-ai:handoff"))
        db.commit()
        _publish_handoff(session.session_no, task.assigned_nurse_id, event)
    return _snapshot(db, task, session, encounter)


def _publish_handoff(session_no, nurse_id, event):
    from app.workers.event_publisher import DialogEventPublisher, NurseEventPublisher

    try:
        publisher = DialogEventPublisher(session_no)
        publisher.publish(event)
        if nurse_id is not None:
            NurseEventPublisher(nurse_id, publisher.redis).publish(event)
    except Exception:
        logger.warning("Outpatient AI handoff could not publish its notification")


def staff_status(db, task_ref, staff):
    task = followup_task(db, task_ref, staff, permission="care:access")
    session = _session(db, task.id)
    result = _snapshot(db, task, session, db.get(PatientEncounter, task.encounter_id))
    result["tools"] = []
    if session is not None:
        from app.services import extraction_service
        db.scalars(select(InteractionEvent).where(InteractionEvent.interaction_session_id==session.id,
            InteractionEvent.event_type==SETUP_TYPE).with_for_update()).all()
        locked=list(db.scalars(select(AssessmentAnswer).join(AssessmentSubmission).where(
            AssessmentSubmission.interaction_session_id==session.id).order_by(AssessmentAnswer.id)
            .with_for_update(of=AssessmentAnswer).execution_options(populate_existing=True)))
        from app.services.ai_candidate_snapshot import snapshot
        hashes={}
        for answer in locked:
            question=db.get(AssessmentQuestion,answer.question_id)
            version=next((r[2] for r in questions._load_instance_rows(db,task.id) if r[2].id==question.scale_version_id),None)
            if version is not None: hashes[answer.id]=snapshot(db,answer,version.content_hash,session.id)

        fields = extraction_service.get_extracted_fields(db, session.session_no).fields
        for field in fields:
            if field.candidate_id in hashes:
                field.review_hash,field.review_sources=hashes[field.candidate_id]
        versions = bound_versions(db, session)
        for instance, scale, version in questions._load_instance_rows(db, task.id):
            spec = collection_spec(version.scale_snapshot or {})
            if spec and spec['collector'] == 'patient' and versions.get(scale.scale_code) == version.id:
                result["tools"].append({
                    "instance_id": instance.id, "scale_code": scale.scale_code,
                    "version_hash": version.content_hash,
                    "candidates": [field for field in fields if field.version_id == version.id and field.source_message_ids],
                })
    return result


def reviewed_evidence(db, task, instance, version, references, values, hashes=None):
    """只引用同任务、同量表版本且已经与医护确认值核对的候选原话。"""
    if set(hashes or {}) != set(references):
        raise AppError(ErrorCode.ERR_COMMON_003, "AI候选核对快照缺失，请刷新候选后重新核对", 409)
    if not references:
        return {}
    from app.services.standard_collection_service import raw_values

    session = _session(db, task.id)
    if session is None:
        raise AppError(ErrorCode.ERR_COMMON_003, "当前任务无门诊 AI 候选", 409)
    spec = collection_spec(version.scale_snapshot or {})
    db.scalars(select(InteractionEvent).where(InteractionEvent.interaction_session_id==session.id,
        InteractionEvent.event_type==SETUP_TYPE).with_for_update()).all()
    scale = db.get(AssessmentScale, instance.scale_id)
    if (not spec or spec['collector'] != 'patient' or scale is None
            or session.patient_id != task.patient_id or session.encounter_id != task.encounter_id
            or bound_versions(db, session).get(scale.scale_code) != version.id):
        raise AppError(ErrorCode.ERR_COMMON_003, "此工具不属于当前会话允许的患者采集版本，请重新核对", 409)
    candidates = list(db.scalars(select(AssessmentAnswer)
        .join(AssessmentSubmission, AssessmentSubmission.id == AssessmentAnswer.submission_id)
        .where(AssessmentSubmission.interaction_session_id == session.id,
               AssessmentSubmission.assessment_instance_id == instance.id,
               AssessmentSubmission.submission_type == "ai_extraction", AssessmentSubmission.deleted == 0,
               AssessmentAnswer.id.in_(set(references.values())), AssessmentAnswer.deleted == 0)
        .order_by(AssessmentAnswer.id).with_for_update(of=AssessmentAnswer).execution_options(populate_existing=True)))
    questions_by_id = {item.id: item for item in db.scalars(select(AssessmentQuestion).where(
        AssessmentQuestion.scale_version_id == version.id, AssessmentQuestion.deleted == 0,
        AssessmentQuestion.id.in_([answer.question_id for answer in candidates]),
    ))}
    by_code = {questions_by_id[answer.question_id].question_code: answer for answer in candidates
               if answer.question_id in questions_by_id}
    actual = raw_values(db, candidates)
    result = {}
    for code, answer_id in references.items():
        answer = by_code.get(code)
        if answer is not None:
            from app.services.ai_candidate_snapshot import snapshot
            actual_hash,_=snapshot(db,answer,version.content_hash,session.id)
            if (hashes or {}).get(code)!=actual_hash:
                raise AppError(ErrorCode.ERR_COMMON_003,"AI候选或原话已变化，请刷新候选后重新核对",409)
        if (answer is None or answer.id != answer_id or not answer.source_message_ids or code not in values
                or code not in actual or not _same_value(answer, values[code], actual[code])):
            raise AppError(ErrorCode.ERR_COMMON_003, "候选答案与送审值不一致，请刷新后核对", 409)
        sources = list(db.scalars(select(InteractionMessage).where(
            InteractionMessage.interaction_session_id == session.id, InteractionMessage.role_type == "患者",
            InteractionMessage.message_no.in_(answer.source_message_ids), InteractionMessage.deleted == 0,
        )))
        if ({message.message_no for message in sources} != set(answer.source_message_ids)
                or any(not ((message.content_text or '').strip() or (message.asr_text or '').strip()) for message in sources)):
            raise AppError(ErrorCode.ERR_COMMON_003, "候选原话无法核验", 409)
        result[code] = answer
    return result


def _same_value(answer, value, actual):
    if answer.answer_type == "number":
        try:
            return not isinstance(value, bool) and Decimal(str(value)) == Decimal(str(answer.answer_number))
        except InvalidOperation:
            return False
    return access.digest(value) == access.digest(actual)


def claim_work(session_no, work_id, attempt):
    with model_base.SessionLocal() as db:
        session = db.scalar(select(InteractionSession).where(InteractionSession.session_no == session_no))
        if session is None or session.interaction_type != SESSION_TYPE:
            return None
        row = db.get(InteractionEvent, work_id, with_for_update=True)
        if (row is None or row.interaction_session_id != session.id or row.event_type != WORK_TYPE
                or row.event_payload["attempt"] != attempt or row.handled_status != "queued"):
            return None
        task = db.get(CareTask, session.task_id)
        encounter = db.get(PatientEncounter, session.encounter_id)
        try:
            _can_continue(task, encounter, session)
        except AppError:
            row.handled_status = "cancelled"
            db.commit()
            return None
        from app.services.agent_dispatch_service import build_session_agent_payload

        patient_info, config = build_session_agent_payload(db, session)
        patient_info = {name: patient_info[name] for name in ("age", "gender")}
        config["bound_versions"] = bound_versions(db, session)
        config["scale_codes"] = list(config["bound_versions"])
        message = db.get(InteractionMessage, row.message_id) if row.message_id else None
        config["source_message_id"] = message.message_no if message else None
        agent = row.event_payload["agent"]
        if attempt > 1 and row.message_id != _latest_answer_id(db, session):
            row.handled_status = "cancelled"
            db.commit()
            return None
        row.handled_status = "running"
        db.commit()
        return agent, patient_info, config


def finish_work(session_no, work_id, attempt, error_code=None):
    with model_base.SessionLocal() as db:
        row = db.get(InteractionEvent, work_id, with_for_update=True)
        if row is None or row.handled_status != "running" or row.event_payload["attempt"] != attempt:
            return
        session = db.get(InteractionSession, row.interaction_session_id)
        if session.session_no != session_no:
            return
        row.handled_status = "cancelled" if session.handoff_required else "failed" if error_code else "succeeded"
        if error_code:
            row.event_payload = {**row.event_payload, "error_code": error_code}
        row.handled_at = datetime.now(UTC)
        db.commit()
