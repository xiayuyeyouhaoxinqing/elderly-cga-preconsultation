"""干预计划状态机和历史版本。"""
from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import or_, select

from app.errors.codes import ErrorCode
from app.errors.handlers import AppError
from app.models import AssessmentReportRevision, CareTask, InterventionPlanVersion as Plan, Patient
from app.services import assessment_workflow_access as access
from app.services.staff_permissions import permissions_for_role, require_permission


def visible_tasks(query, staff):
    reviewer = (select(AssessmentReportRevision.reviewer_staff_id)
                .where(AssessmentReportRevision.task_id == CareTask.id, AssessmentReportRevision.deleted == 0)
                .order_by(AssessmentReportRevision.version_no.desc()).limit(1).scalar_subquery())
    scope = CareTask.assigned_nurse_id == staff.id
    if staff.role_code == "doctor":
        scope = or_(scope, reviewer == staff.id)
    return query.where(CareTask.deleted == 0, scope)


def followup_task(db, task_ref, staff, **options):
    task = access.workflow_task(db, task_ref, staff, **options)
    if staff.role_code != "doctor" and task.assigned_nurse_id != staff.id:
        raise AppError(ErrorCode.ERR_COMMON_002, "当前职工不是任务负责人", 403)
    return task


def conflict(message="计划状态或版本已变化"):
    return AppError(ErrorCode.ERR_PLAN_002, message, 409)


def _latest(db, task_id):
    return db.scalar(select(Plan).where(Plan.task_id == task_id, Plan.deleted == 0)
                     .order_by(Plan.version_no.desc()).limit(1))


def _dto(db, row, task, staff, latest=None):
    latest = latest if latest is not None else _latest(db, task.id)
    current = latest.id == row.id and task.task_status != "cancelled"
    permissions = permissions_for_role(staff.role_code)
    manage = current and "plans:manage" in permissions
    editable = manage and row.state in {"draft", "returned"}
    root = db.scalar(select(Plan.id).where(Plan.task_id == task.id, Plan.version_no == 1))
    patient = db.get(Patient, task.patient_id)
    return {
        "id": row.id, "plan_id": root, "plan_no": row.plan_no, "task_id": task.id, "task_no": task.task_no,
        "patient_id": task.patient_id, "patient_name": patient.patient_name, "version_no": row.version_no,
        "lock_version": row.lock_version, "previous_version_id": row.previous_version_id, "state": row.state,
        **row.content, **row.lifecycle, "created_at": access.aware(row.create_time),
        "updated_at": access.aware(row.update_time),
        "capabilities": {
            "can_edit": editable, "can_submit": editable,
            "can_confirm": current and "plans:confirm" in permissions and row.state == "pending_confirm",
            "can_create_revision": manage and row.state == "confirmed",
        },
    }


def _load(db, plan_id, staff, permission="plans:read", write=False):
    row = db.get(Plan, plan_id)
    if row is None or row.deleted:
        raise AppError(ErrorCode.ERR_PLAN_001)
    task = followup_task(db, row.task_id, staff, permission=permission, for_update=write)
    if write:
        db.refresh(row)
    return row, task


def list_plans(db, staff, task_id, state):
    require_permission(staff, "plans:read")
    latest_id = (select(Plan.id).where(Plan.task_id == CareTask.id, Plan.deleted == 0)
                 .order_by(Plan.version_no.desc()).limit(1).correlate(CareTask).scalar_subquery())
    query = visible_tasks(select(Plan, CareTask).join(CareTask, CareTask.id == Plan.task_id), staff)
    query = query.where(Plan.id == latest_id)
    if task_id is not None:
        followup_task(db, task_id, staff, permission="plans:read")
        query = query.where(Plan.task_id == task_id)
    if state is not None:
        query = query.where(Plan.state == state)
    return [_dto(db, row, task, staff, row) for row, task in db.execute(query.order_by(Plan.id.desc()))]


def detail(db, plan_id, staff):
    row, task = _load(db, plan_id, staff)
    return _dto(db, row, task, staff)


def history(db, plan_id, staff):
    _, task = _load(db, plan_id, staff)
    return _history(db, task, staff)


def history_for_task(db, task_ref, staff):
    task = followup_task(db, task_ref, staff, permission="plans:read")
    return _history(db, task, staff)


def _history(db, task, staff):
    rows = list(db.scalars(select(Plan).where(Plan.task_id == task.id, Plan.deleted == 0)
                           .order_by(Plan.version_no.desc())))
    return [_dto(db, row, task, staff, rows[0]) for row in rows]


def _new(db, task, staff, content, previous=None, reason=None):
    row = Plan(
        task_id=task.id, plan_no=previous.plan_no if previous else f"IP-{uuid4().hex}",
        previous_version_id=previous.id if previous else None,
        version_no=previous.version_no + 1 if previous else 1, lock_version=1,
        state="draft", content=content, creator=staff.staff_no,
        lifecycle={
            "created_by": access.operator_for(staff).model_dump(), "revision_reason": reason,
            "submitted_by": None, "submitted_at": None, "confirmed_by": None, "confirmed_at": None,
            "decision_note": None, "decided_by": None, "decided_at": None, "decisions": [],
        },
    )
    db.add(row)
    access.workflow_audit(db, staff, "revise" if previous else "create", "intervention_plan", row,
                          version_no=row.version_no, task_id=task.id)
    db.commit()
    return _dto(db, row, task, staff)


def create(db, task_ref, staff, body):
    task = followup_task(db, task_ref, staff, permission="plans:manage", for_update=True)
    access.writable_task(task)
    content = body.model_dump(mode="json")
    current = _latest(db, task.id)
    if current:
        if current.version_no == 1 and current.state == "draft" and current.content == content:
            return _dto(db, current, task, staff, current)
        raise conflict("任务已有干预计划")
    return _new(db, task, staff, content)


def revise(db, plan_id, staff, body):
    row, task = _load(db, plan_id, staff, "plans:manage", write=True)
    access.writable_task(task)
    latest = _latest(db, task.id)
    if latest.previous_version_id == row.id and latest.lifecycle["revision_reason"] == body.revision_reason:
        return _dto(db, latest, task, staff, latest)
    if latest.id != row.id or row.state != "confirmed":
        raise conflict("仅当前已确认版本可创建修订")
    return _new(db, task, staff, row.content, row, body.revision_reason)


def transition(db, plan_id, staff, body, action):
    review = action in {"confirm", "return"}
    row, task = _load(db, plan_id, staff, "plans:confirm" if review else "plans:manage", write=True)
    target = {"edit": "draft", "submit": "pending_confirm", "confirm": "confirmed", "return": "returned"}[action]
    actor = access.operator_for(staff).model_dump()
    last_actor = row.lifecycle["decided_by"] or {}
    if review and row.state == target and last_actor.get("staff_id") == staff.id and row.lifecycle["decision_note"] == body.note:
        return _dto(db, row, task, staff)
    access.writable_task(task)
    allowed = {"pending_confirm"} if review else {"draft", "returned"}
    if _latest(db, task.id).id != row.id or row.state not in allowed or row.lock_version != body.expected_version_no:
        raise conflict()
    life = dict(row.lifecycle)
    now = datetime.now(UTC).isoformat()
    if action == "edit":
        row.content = body.model_dump(mode="json", exclude={"expected_version_no"})
        life.update(submitted_by=None, submitted_at=None)
    elif action == "submit":
        life.update(submitted_by=actor, submitted_at=now)
    else:
        life.update(decided_by=actor, decided_at=now, decision_note=body.note)
        life["decisions"] = [*life["decisions"], {"state": target, "operator": actor, "at": now, "note": body.note}]
        if action == "confirm":
            life.update(confirmed_by=actor, confirmed_at=now)
    row.lifecycle = life
    row.state = target
    row.lock_version += 1
    row.updator = staff.staff_no
    access.workflow_audit(db, staff, action, "intervention_plan", row,
                          version_no=row.version_no, lock_version=row.lock_version, state=target)
    db.commit()
    return _dto(db, row, task, staff)
