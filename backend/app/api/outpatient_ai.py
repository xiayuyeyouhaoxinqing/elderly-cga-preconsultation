"""门诊 AI 候选采集和人工接管接口。"""
from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import StringConstraints

from app.api.dependencies import DbSession, require_assessment_patient, require_staff
from app.models import Patient, PatientEncounter, StaffAccount
from app.schemas.response import ok
from app.schemas.tool_execution import StrictModel
from app.services import outpatient_ai_service as ai

router = APIRouter(prefix="/api", tags=["outpatient-ai"])
PatientContext = Annotated[tuple[Patient, PatientEncounter], Depends(require_assessment_patient)]
Staff = Annotated[StaffAccount, Depends(require_staff)]


class RetryRequest(StrictModel):
    request_key: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]


@router.get("/patient/tasks/{task_ref}/outpatient-ai")
def patient_status(task_ref: str, db: DbSession, actor: PatientContext):
    return ok(ai.patient_status(db, task_ref, *actor))


@router.post("/patient/tasks/{task_ref}/outpatient-ai/start")
def start(task_ref: str, db: DbSession, actor: PatientContext):
    return ok(ai.start(db, task_ref, *actor))


@router.post("/patient/tasks/{task_ref}/outpatient-ai/work/{work_id}/retry")
def retry(task_ref: str, work_id: int, body: RetryRequest, db: DbSession, actor: PatientContext):
    return ok(ai.retry(db, task_ref, *actor, work_id, body.request_key))


@router.post("/patient/tasks/{task_ref}/outpatient-ai/handoff")
def patient_handoff(task_ref: str, db: DbSession, actor: PatientContext):
    return ok(ai.handoff(db, task_ref, *actor))


@router.get("/tasks/{task_ref}/outpatient-ai")
def staff_status(task_ref: str, db: DbSession, staff: Staff):
    return ok(ai.staff_status(db, task_ref, staff))


@router.post("/tasks/{task_ref}/outpatient-ai/handoff")
def staff_handoff(task_ref: str, db: DbSession, staff: Staff):
    return ok(ai.handoff(db, task_ref, staff))
