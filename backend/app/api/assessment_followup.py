"""B1 干预计划和 B2 复评接口。"""
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query

from app.api.dependencies import DbSession, require_staff
from app.models import StaffAccount
from app.schemas.assessment_followup import (
    PlanContent, PlanDecision, PlanEdit, PlanRevision, PlanVersion, ReassessmentCreate,
)
from app.schemas.response import ok
from app.services import intervention_plan_service as plans, reassessment_service as batches

router = APIRouter(prefix="/api", tags=["assessment-followup"])
Staff = Annotated[StaffAccount, Depends(require_staff)]
PlanState = Literal["draft", "pending_confirm", "confirmed", "returned"]
BatchState = Literal["scheduled", "in_progress", "completed", "cancelled"]


@router.get("/intervention-plans")
def list_plans(db: DbSession, staff: Staff, task_id: Annotated[int | None, Query(gt=0)] = None,
               state: PlanState | None = None):
    return ok(plans.list_plans(db, staff, task_id, state))


@router.post("/tasks/{task_ref}/intervention-plans")
def create_plan(task_ref: str, body: PlanContent, db: DbSession, staff: Staff):
    return ok(plans.create(db, task_ref, staff, body))


@router.get("/tasks/{task_ref}/intervention-plans")
def task_plan_history(task_ref: str, db: DbSession, staff: Staff):
    return ok(plans.history_for_task(db, task_ref, staff))


@router.get("/intervention-plans/{plan_id}")
def plan_detail(plan_id: int, db: DbSession, staff: Staff):
    return ok(plans.detail(db, plan_id, staff))


@router.put("/intervention-plans/{plan_id}")
def edit_plan(plan_id: int, body: PlanEdit, db: DbSession, staff: Staff):
    return ok(plans.transition(db, plan_id, staff, body, "edit"))


@router.post("/intervention-plans/{plan_id}/submit")
def submit_plan(plan_id: int, body: PlanVersion, db: DbSession, staff: Staff):
    return ok(plans.transition(db, plan_id, staff, body, "submit"))


@router.post("/intervention-plans/{plan_id}/decision/{action}")
def decide_plan(plan_id: int, action: Literal["confirm", "return"], body: PlanDecision, db: DbSession, staff: Staff):
    return ok(plans.transition(db, plan_id, staff, body, action))


@router.post("/intervention-plans/{plan_id}/revisions")
def revise_plan(plan_id: int, body: PlanRevision, db: DbSession, staff: Staff):
    return ok(plans.revise(db, plan_id, staff, body))


@router.get("/intervention-plans/{plan_id}/revisions")
def plan_history(plan_id: int, db: DbSession, staff: Staff):
    return ok(plans.history(db, plan_id, staff))


@router.get("/reassessments/options")
def reassessment_options(source_task_id: Annotated[int, Query(gt=0)], db: DbSession, staff: Staff):
    return ok(batches.options(db, source_task_id, staff))


@router.post("/reassessments")
def create_reassessment(body: ReassessmentCreate, db: DbSession, staff: Staff):
    return ok(batches.create(db, staff, body))


@router.get("/reassessments")
def list_reassessments(db: DbSession, staff: Staff, patient_id: Annotated[int | None, Query(gt=0)] = None,
                       state: BatchState | None = None):
    return ok(batches.list_batches(db, staff, patient_id, state))


@router.get("/reassessments/{batch_id}")
def reassessment_detail(batch_id: int, db: DbSession, staff: Staff):
    return ok(batches.detail(db, batch_id, staff))


@router.get("/reassessments/{batch_id}/comparison")
def reassessment_comparison(batch_id: int, db: DbSession, staff: Staff):
    return ok(batches.comparison(db, batch_id, staff))


@router.post("/reassessments/{batch_id}/cancel")
def cancel_reassessment(batch_id: int, db: DbSession, staff: Staff):
    return ok(batches.cancel(db, batch_id, staff))
