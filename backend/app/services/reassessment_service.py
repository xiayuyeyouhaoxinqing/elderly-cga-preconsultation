"""复评排期、独立采集与固定历史基线。"""
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from sqlalchemy import select

from app.errors.codes import ErrorCode
from app.errors.handlers import AppError
from app.models import (
    AssessmentInstance, AssessmentSubmission, CareTask, InterventionPlanVersion, Patient, PatientEncounter,
    ReassessmentBatch as Batch,
)
from app.schemas.patient import OUTPATIENT_ACTIVE
from app.services.assessment_consent_service import bind_outpatient_consent
from app.services import assessment_workflow_access as access, questionnaire_service as questionnaire
from app.services.intervention_plan_service import followup_task, visible_tasks
from app.services.staff_permissions import permissions_for_role, require_permission
from app.services.standard_tool_identity import identify_standard
from app.services.tool_execution_service import results_for_task


def _today():
    return datetime.now(timezone(timedelta(hours=8))).date()


def _bindings(db, task):
    result = {}
    duplicates = set()
    for instance, scale, version in questionnaire._load_instance_rows(db, task.id):
        if code := identify_standard(version.scale_snapshot or {}):
            code = f"cga_{code}"
            if code in result:
                duplicates.add(code)
            result[code] = (instance, scale, version)
    return {code: value for code, value in result.items() if code not in duplicates}


def _historical(result):
    if result is None or result.submission_id is None or result.result_kind in {"not_collected", "draft"}:
        return None
    return {
        "submission_id": result.submission_id, "assessment_instance_id": result.instance_id,
        "assessed_at": result.submitted_at, "scale_version_code": result.version_code,
        "scale_version_hash": result.version_hash, "result": result.model_dump(mode="json"),
        "missing_fields": [key for key in ("total_score", "risk_level") if getattr(result, key) is None],
    }


def _results(db, task):
    return {item.instance_id: item for item in results_for_task(db, task)}


def options(db, task_ref, staff):
    task = followup_task(db, task_ref, staff, permission="reassessments:read")
    plan = db.scalar(select(InterventionPlanVersion).where(
        InterventionPlanVersion.task_id == task.id, InterventionPlanVersion.state == "confirmed",
        InterventionPlanVersion.deleted == 0,
    ).order_by(InterventionPlanVersion.version_no.desc()).limit(1))
    current = _results(db, task)
    return {
        "source_task_id": task.id, "source_plan_version_id": plan.id if plan else None,
        "scheduled_date_min": _today(), "suggested_date": plan.content.get("reassessment_date") if plan else None,
        "tools": [{
            "tool_code": code, "tool_name": scale.scale_name, "scale_version_code": version.version_code,
            "has_history": _historical(current.get(instance.id)) is not None,
        } for code, (instance, scale, version) in _bindings(db, task).items()],
    }


def _load(db, batch_id, staff, *, write=False):
    row = db.get(Batch, batch_id)
    if row is None or row.deleted:
        raise AppError(ErrorCode.ERR_REASSESS_001)
    task = followup_task(db, row.task_id, staff, for_update=write,
                         permission="reassessments:manage" if write else "reassessments:read")
    return row, task


def _detail(db, row, task, staff):
    child = questionnaire._resolve_task(db, str(row.collection_task_id))
    results = _results(db, child)
    tools = []
    for code, metadata in row.tools.items():
        current = _historical(results.get(metadata["instance_id"]))
        tools.append({
            "tool_code": code, "tool_name": metadata["name"], "state": "collected" if current else "pending",
            "source_instance_id": metadata["source_instance_id"], "collection_instance_id": metadata["instance_id"],
            "previous_result": metadata["previous"], "current_result": current,
        })
    count = sum(item["state"] == "collected" for item in tools)
    started = db.scalar(
        select(AssessmentSubmission.id).join(AssessmentInstance)
        .where(AssessmentInstance.task_id == child.id, AssessmentInstance.deleted == 0, AssessmentSubmission.deleted == 0)
        .limit(1)
    ) is not None
    state = ("cancelled" if child.task_status == "cancelled" else
             "completed" if count == len(tools) else "in_progress" if started else "scheduled")
    manage = "reassessments:manage" in permissions_for_role(staff.role_code) and staff.id == child.assigned_nurse_id
    return {
        "id": row.id, "batch_no": child.task_no, "patient_id": task.patient_id,
        "patient_name": db.get(Patient, task.patient_id).patient_name, "source_task_id": task.id,
        "source_task_no": task.task_no, "source_plan_version_id": row.source_plan_version_id,
        "collection_task_id": child.id, "scheduled_date": row.scheduled_date, "state": state,
        "tool_count": len(tools), "completed_count": count, "created_by": row.operator,
        "created_at": access.aware(row.create_time), "tools": tools,
        "capabilities": {"can_cancel": manage and state == "scheduled", "can_collect": manage and state in {"scheduled", "in_progress"}},
    }


def create(db, staff, body):
    task = followup_task(db, body.source_task_id, staff, permission="reassessments:manage", for_update=True)
    payload = body.model_dump(mode="json", exclude={"request_key"})
    payload["tool_codes"] = sorted(body.tool_codes)
    previous, keys = access.replay_request(
        db, Batch, task.id, staff, body.request_key or access.digest(payload), payload,
    )
    if previous:
        return _detail(db, previous, task, staff)
    access.writable_task(task)
    if body.scheduled_date < _today():
        raise AppError(ErrorCode.ERR_COMMON_001, "排期不能早于今天", 422)
    if body.source_plan_version_id is not None:
        plan = db.get(InterventionPlanVersion, body.source_plan_version_id)
        if not plan or plan.deleted or plan.task_id != task.id or plan.state != "confirmed":
            raise AppError(ErrorCode.ERR_COMMON_001, "须引用同一任务的已确认计划", 422)
    bound = _bindings(db, task)
    if not set(body.tool_codes) <= bound.keys():
        raise AppError(ErrorCode.ERR_COMMON_001, "仅可选择原任务中唯一绑定的标准工具", 422)
    history = _results(db, task)
    child = CareTask(
        task_no=f"RA-{uuid4().hex}", patient_id=task.patient_id, encounter_id=task.encounter_id,
        parent_task_id=task.id, task_type="reassessment", task_name="老年综合评估复评",
        task_source="manual", collection_mode="traditional_form", task_status="pending",
        assigned_nurse_id=staff.id, creator=staff.staff_no,
    )
    db.add(child)
    db.flush()
    if db.get(PatientEncounter, task.encounter_id).encounter_status == OUTPATIENT_ACTIVE:
        bind_outpatient_consent(db, child, now=datetime.now(timezone.utc))
    tools = {}
    for code in sorted(body.tool_codes):
        original, scale, version = bound[code]
        item = AssessmentInstance(
            instance_no=f"RAI-{uuid4().hex}", task_id=child.id, patient_id=child.patient_id,
            encounter_id=child.encounter_id, scale_id=scale.id, scale_version_id=version.id,
            assessment_scene="reassessment", instance_status="not_started",
            patient_name_snapshot=original.patient_name_snapshot, form_snapshot=original.form_snapshot,
        )
        db.add(item)
        db.flush()
        baseline = _historical(history.get(original.id))
        if baseline:
            baseline["assessed_at"] = baseline["result"]["submitted_at"]
        tools[code] = {"name": scale.scale_name, "source_instance_id": original.id,
                       "instance_id": item.id, "previous": baseline}
    row = Batch(task_id=task.id, collection_task_id=child.id, source_plan_version_id=body.source_plan_version_id,
                scheduled_date=body.scheduled_date, tools=tools, operator=access.operator_for(staff).model_dump(), **keys)
    db.add(row)
    access.workflow_audit(db, staff, "create", "reassessment_batch", row, collection_task_id=child.id)
    db.commit()
    return _detail(db, row, task, staff)


def detail(db, batch_id, staff):
    row, task = _load(db, batch_id, staff)
    return _detail(db, row, task, staff)


def list_batches(db, staff, patient_id, state):
    require_permission(staff, "reassessments:read")
    query = visible_tasks(select(Batch, CareTask).join(CareTask, Batch.task_id == CareTask.id), staff)
    query = query.where(Batch.deleted == 0)
    if patient_id is not None:
        query = query.where(CareTask.patient_id == patient_id)
    details = (_detail(db, row, task, staff) for row, task in db.execute(query.order_by(Batch.id.desc())))
    return [item for item in details if state is None or item["state"] == state]


def cancel(db, batch_id, staff):
    row, task = _load(db, batch_id, staff, write=True)
    child = access.workflow_task(db, row.collection_task_id, staff, permission="reassessments:manage", for_update=True)
    if child.task_status != "cancelled":
        if _detail(db, row, task, staff)["state"] != "scheduled":
            raise AppError(ErrorCode.ERR_REASSESS_002, "仅未开始的复评可取消", 409)
        child.task_status = "cancelled"
        access.workflow_audit(db, staff, "cancel", "reassessment_batch", row, collection_task_id=child.id)
        db.commit()
    return _detail(db, row, task, staff)


def comparison(db, batch_id, staff):
    batch = detail(db, batch_id, staff)
    items = []
    for tool in batch["tools"]:
        before, after = tool["previous_result"], tool["current_result"]
        score_change = level_change = version_diff = None
        missing = []
        if not before:
            missing.append("previous_result")
        if not after:
            missing.append("current_result")
        if before and after:
            old, new = before["result"], after["result"]
            versions = ("version_hash", "version_code", "calculator_id")
            version_diff = {
                key: {"from": old[key], "to": new[key]} for key in versions if old[key] != new[key]
            } or None
            for prefix, result in (("previous", before), ("current", after)):
                missing.extend(f"{prefix}.{key}" for key in result["missing_fields"])
            if not version_diff and old["version_hash"] and old["result_kind"] == new["result_kind"] == "score":
                if old["total_score"] is not None and new["total_score"] is not None:
                    score_change = new["total_score"] - old["total_score"]
            if not version_diff and old["risk_level"] != new["risk_level"] and None not in (old["risk_level"], new["risk_level"]):
                level_change = {"from": old["risk_level"], "to": new["risk_level"]}
        items.append({
            "tool_code": tool["tool_code"], "tool_name": tool["tool_name"], "previous": before, "current": after,
            "score_change": score_change, "level_change": level_change, "version_diff": version_diff,
            "missing_fields": missing,
        })
    return {"batch_id": batch_id, "items": items}
