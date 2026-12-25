"""任务初筛、互选、例外及工具进度。"""

from datetime import UTC, datetime

from pydantic import ValidationError
from sqlalchemy import func, select

from app.errors.codes import ErrorCode
from app.errors.handlers import AppError
from app.models import AssessmentFieldRevision, AssessmentPathRevision
from app.schemas.assessment_workflow import TaskProgress, ToolProgressItem
from app.schemas.tool_execution import DispositionDecision
from app.services import assessment_workflow_access as access
from app.services.tool_execution_service import execution_contract, results_for_task

SCREENING_GATE = {
    "cga_b03": "mobility_difficulty",
    "cga_b11": "urinary_symptoms",
    "cga_b12": "constipation_bother",
    "cga_b13": "insomnia_bother",
    "cga_b14": "chronic_pain",
    "cga_b15": "chronic_pain",
    "cga_b16": "pressure_injury_indicator",
    "cga_b17": "swallowing_screen_positive",
    "cga_b20": "nutrition_screen_positive",
}
ALTERNATIVE_GROUP = {
    "cga_b06": "hearing_choice", "cga_b07": "hearing_choice",
    "cga_b14": "pain_choice", "cga_b15": "pain_choice",
    "cga_b18": "nutrition_choice", "cga_b19": "nutrition_choice",
}


def latest_path(db, task_id):
    return db.scalar(
        select(AssessmentPathRevision)
        .where(AssessmentPathRevision.task_id == task_id, AssessmentPathRevision.deleted == 0)
        .order_by(AssessmentPathRevision.version_no.desc()).limit(1)
    )


def collection_restrictions(db, task_id):
    """只读当前路径的明确限制，保留待定与未批准例外。"""
    path = latest_path(db, task_id)
    if path is None:
        return {}
    restrictions = {}
    for code, tool in path.snapshot["tools"].items():
        if tool.get("applicability") == "not_applicable":
            restrictions[code] = "当前路径标记该工具不适用"
        elif path.snapshot["decisions"].get(code, {}).get("approved"):
            restrictions[code] = "该工具已按审核决定结束采集"
    return restrictions


def assert_collection_allowed(db, task_id, tool_code):
    """在任务锁内校验新采集；无路径的历史任务维持既有行为。"""
    reason = collection_restrictions(db, task_id).get(tool_code)
    if reason:
        raise AppError(ErrorCode.ERR_COMMON_003, reason, 409)


def _tool_path(code, answers, choices, contract_hash):
    gate = SCREENING_GATE.get(code)
    group = ALTERNATIVE_GROUP.get(code)
    if gate and gate not in answers:
        return {"applicability": "pending_rule"}
    if gate and not answers[gate]:
        return {
            "applicability": "not_applicable", "reason_code": "screening_negative",
            "reason_text": "已记录的前置筛查未触发该工具",
            "rule_ref": f"{contract_hash}:{gate}",
        }
    if group is None:
        return {"applicability": "applicable"}
    choice = choices.get(group)
    if choice is None:
        return {"applicability": "pending_rule"}
    if choice["tool_code"] == code:
        return {"applicability": "applicable", "override_reason": choice.get("reason_text")}
    return {
        "applicability": "not_applicable", "reason_code": "alternative_selected",
        "reason_text": choice.get("reason_text") or "已按自评能力选择互选工具",
        "alternative_tool_code": choice["tool_code"], "rule_ref": f"{contract_hash}:{group}",
        "override_reason": choice.get("reason_text"),
    }


def save_screening(db, task_ref, staff, request):
    task = access.workflow_task(db, task_ref, staff, permission="field:record", for_update=True)
    previous, keys = access.replay_request(
        db, AssessmentPathRevision, task.id, staff, request.request_key,
        {"operation": "screening", "input": request.model_dump(mode="json")},
    )
    if previous is not None:
        return _progress(db, task, previous)
    access.writable_task(task)
    current = latest_path(db, task.id)
    version = current.version_no if current else 0
    access.check_version(request.expected_version_no, version)
    tools = access.bound_tools(db, task.id)
    if not tools:
        raise AppError(ErrorCode.ERR_COMMON_003, "任务未绑定标准工具", 409)
    contract = execution_contract()
    choices = {
        key: value.model_dump(mode="json")
        for key, value in (
            ("hearing_choice", request.hearing_choice), ("nutrition_choice", request.nutrition_choice),
        ) if value is not None
    }
    if request.answers.get("chronic_pain") is True and "pain_self_report_possible" in request.answers:
        code = "cga_b14" if request.answers["pain_self_report_possible"] else "cga_b15"
        if any(ALTERNATIVE_GROUP.get(tool) == "pain_choice" for tool in tools):
            choices["pain_choice"] = {"tool_code": code}
    if any(choice["tool_code"] not in tools for choice in choices.values()):
        raise AppError(ErrorCode.ERR_COMMON_001, "互选工具未绑定到本任务", 422)

    stamp = datetime.now(UTC)
    row = AssessmentPathRevision(
        task_id=task.id, version_no=version + 1, contract_hash=contract.content_hash,
        creator=staff.staff_no, create_time=stamp, update_time=stamp, **keys,
        snapshot={
            "answers": request.answers, "choices": choices,
            "tools": {code: _tool_path(code, request.answers, choices, contract.content_hash) for code in tools},
            "operator": access.operator_for(staff).model_dump(mode="json"),
            "screened_at": stamp.isoformat(), "decisions": {},
        },
    )
    db.add(row)
    access.workflow_audit(db, staff, "screening", "assessment_path", row, version_no=row.version_no)
    db.commit()
    return _progress(db, task, row)


def save_disposition(db, task_ref, tool_code, staff, request):
    is_reviewer = staff.role_code == "doctor"
    task = access.workflow_task(
        db, task_ref, staff, permission="scales:review" if is_reviewer else "field:record", for_update=True,
    )
    previous, keys = access.replay_request(
        db, AssessmentPathRevision, task.id, staff, request.request_key,
        {"operation": "disposition", "tool": tool_code, "input": request.model_dump(mode="json")},
    )
    if previous is not None:
        return _progress(db, task, previous)
    access.writable_task(task)
    current = latest_path(db, task.id)
    if current is None or tool_code not in current.snapshot["tools"] or tool_code not in access.bound_tools(db, task.id):
        raise AppError(ErrorCode.ERR_COMMON_003, "当前路径未关联该工具", 409)
    access.check_version(request.expected_version_no, current.version_no)
    existing = current.snapshot["decisions"].get(tool_code)
    if existing and existing["approved"] and not is_reviewer:
        raise AppError(ErrorCode.ERR_COMMON_002, "已审核的处置由审核医生修订", 403)
    if request.disposition == "not_applicable" and (
        not is_reviewer or request.reason_code != "manual_not_applicable"
        or request.rule_ref != f"{current.contract_hash}:manual:{tool_code}"
    ):
        raise AppError(ErrorCode.ERR_COMMON_001, "人工不适用须由审核医生引用本路径规则", 422)
    if request.disposition != "not_applicable" and request.rule_ref is not None:
        raise AppError(ErrorCode.ERR_COMMON_001, "该处置不接受路径规则引用", 422)
    try:
        decision = DispositionDecision(
            tool_code=tool_code, disposition=request.disposition, reason_code=request.reason_code,
            reason_text=request.reason_text, rule_ref=request.rule_ref, evidence_refs=request.evidence_refs,
            operator=access.operator_for(staff), decided_at=datetime.now(UTC),
        )
    except ValidationError as exc:
        raise AppError(ErrorCode.ERR_COMMON_001, "处置原因或证据不符合执行契约", 422) from exc
    access.validate_evidence(db, task, request.evidence_refs)
    snapshot = {
        **current.snapshot,
        "decisions": {
            **current.snapshot["decisions"],
            tool_code: {
                "decision": decision.model_dump(mode="json"), "approved": is_reviewer,
                "override_reason": decision.reason_text if decision.disposition == "not_applicable" else None,
            },
        },
    }
    row = AssessmentPathRevision(
        task_id=task.id, version_no=current.version_no + 1, contract_hash=current.contract_hash,
        screening_revision_id=current.screening_revision_id or current.id, snapshot=snapshot,
        creator=staff.staff_no, **keys,
    )
    db.add(row)
    access.workflow_audit(
        db, staff, "disposition", "assessment_path", row,
        tool_code=tool_code, version_no=row.version_no, disposition=decision.disposition, approved=is_reviewer,
    )
    db.commit()
    return _progress(db, task, row)


def _submitted_field_tools(db, task_id):
    table = AssessmentFieldRevision
    latest = (
        select(func.max(table.id).label("id"))
        .where(table.task_id == task_id, table.deleted == 0).group_by(table.record_no).subquery()
    )
    return set(db.scalars(select(table.tool_code).join(latest, latest.c.id == table.id).where(table.state == "submitted")))


def _collection_state(result, requires_onsite, has_field_submission):
    if result is None or result.result_kind == "not_collected":
        if has_field_submission:
            return "pending_review"
        return "pending_onsite" if requires_onsite else "pending"
    if result.result_kind == "draft":
        return "in_progress"
    if result.result_kind == "not_triggered":
        return "completed"
    review = result.latest_review or {}
    if (
        result.result_kind in {"score", "qualitative", "requires_clinical_review"}
        and review.get("applies_to_selected_submission") and review.get("status") == "confirmed"
    ):
        return "completed"
    return "pending_review"


def _item_disposition(row, saved, path, code):
    if saved:
        decision = DispositionDecision.model_validate(saved["decision"])
        return decision, saved["approved"]
    if path["applicability"] != "not_applicable":
        return None, False
    return DispositionDecision(
        tool_code=code, disposition="not_applicable", reason_code=path["reason_code"],
        reason_text=path["reason_text"], rule_ref=path["rule_ref"],
        evidence_refs=[{"kind": "screening_record", "id": row.screening_revision_id or row.id}],
        alternative_tool_code=path.get("alternative_tool_code"),
        operator=row.snapshot["operator"], decided_at=row.snapshot["screened_at"],
    ), True


def report_dispositions(db, task_id):
    """从当前路径读取报告所需的处置，不读取或重算量表分值。"""
    row = latest_path(db, task_id)
    if row is None:
        return
    decisions = row.snapshot["decisions"]
    for code, path in sorted(row.snapshot["tools"].items()):
        decision, approved = _item_disposition(row, decisions.get(code), path, code)
        if decision is not None:
            yield row, decision, approved


def _progress(db, task, row):
    actual = {
        result.standard_tool_code: result for result in results_for_task(db, task)
        if result.standard_tool_code is not None
    }
    field_submissions = _submitted_field_tools(db, task.id)
    routes = row.snapshot["tools"] if row else {}
    decisions = row.snapshot["decisions"] if row else {}
    pending = set()
    tools = []
    for tool in execution_contract().tools:
        code = tool.tool_code
        if code not in actual:
            continue
        path = routes.get(code, {"applicability": "pending_rule"})
        saved = decisions.get(code)
        decision, approved = _item_disposition(row, saved, path, code)
        applicability = (
            "not_applicable" if decision and decision.disposition == "not_applicable" else path["applicability"]
        )
        result = actual[code]
        state = _collection_state(result, tool.requires_onsite, code in field_submissions)
        if not approved or applicability == "pending_rule":
            if applicability == "pending_rule" or (state in {"pending", "in_progress"} and not decision):
                pending.add("collecting")
            elif decision or state == "pending_review":
                pending.add("pending_review")
            elif state == "pending_onsite":
                pending.add("pending_onsite")
        tools.append(ToolProgressItem(
            tool_code=code, tool_name=tool.name, applicability=applicability, collection_state=state,
            collection_result=result if result.result_kind != "not_collected" else None,
            disposition=decision, override_reason=(saved or {}).get("override_reason") or path.get("override_reason"),
            requires_onsite=tool.requires_onsite,
            updated_at=decision.decided_at if decision else access.aware(row.update_time) if row else None,
            updated_by=decision.operator.staff_no if decision else row.creator if row else None,
        ))
    priority = ("collecting", "pending_onsite", "pending_review")
    return TaskProgress(
        task_id=task.id, task_no=task.task_no, version_no=row.version_no if row else 0,
        path_version=row.contract_hash if row else None,
        screening_answers=row.snapshot["answers"] if row else {},
        hearing_choice=row.snapshot["choices"].get("hearing_choice") if row else None,
        nutrition_choice=row.snapshot["choices"].get("nutrition_choice") if row else None,
        screening_completed=bool(row and tools and all(tool.applicability != "pending_rule" for tool in tools)),
        progress_stage=next((stage for stage in priority if stage in pending), "completed" if tools else "collecting"),
        tools=tools, updated_at=access.aware(row.update_time if row else task.update_time),
    )


def read_progress(db, task_ref, staff):
    task = access.workflow_task(db, task_ref, staff)
    return _progress(db, task, latest_path(db, task.id))
