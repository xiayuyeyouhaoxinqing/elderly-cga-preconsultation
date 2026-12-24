"""C6—C8 业务资源操作记录。"""
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query

from app.api.dependencies import DbSession, require_staff
from app.models import StaffAccount
from app.schemas.response import ok
from app.services import audit_service, export_job_service, intervention_plan_service, reassessment_service

router = APIRouter(prefix="/api", tags=["assessment-activity"])
Staff = Annotated[StaffAccount, Depends(require_staff)]
Resource = Literal["intervention-plans", "reassessments", "export-jobs"]


@router.get("/{resource}/{resource_id}/activity")
def activity(
    resource: Resource, resource_id: int, db: DbSession, staff: Staff,
    cursor: Annotated[int | None, Query(gt=0)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
):
    if resource == "intervention-plans":
        intervention_plan_service._load(db, resource_id, staff)
        target = "intervention_plan"
    elif resource == "reassessments":
        reassessment_service._load(db, resource_id, staff)
        target = "reassessment_batch"
    else:
        export_job_service.get_export_job(db, resource_id, staff=staff)
        target = "export_job"
    rows = audit_service.list_audit_logs(db, target_type=target, target_id=resource_id,
                                        cursor=cursor, limit=limit)
    return ok({
        "items": [{
            "id": row.id, "operation": row.operation_type, "result": row.result_status,
            "operator_name": row.operator_name, "operator_role": row.operator_role,
            "occurred_at": row.occurred_at,
        } for row in rows],
        "next_cursor": rows[-1].id if len(rows) == limit else None,
    })
