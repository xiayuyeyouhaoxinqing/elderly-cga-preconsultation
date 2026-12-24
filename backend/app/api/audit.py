"""操作审计查询接口（只读，不提供写入/修改/删除）。"""
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.dependencies import require_audit_reader
from app.models.base import get_db
from app.models.staff_account import StaffAccount
from app.schemas.audit import AuditLogDto, AuditLogListDto
from app.schemas.response import ApiResponse, ok
from app.services import audit_service

router = APIRouter(prefix="/api/audit-logs", tags=["audit"])
Db = Annotated[Session, Depends(get_db)]
AuditReader = Annotated[StaffAccount, Depends(require_audit_reader)]


@router.get("", response_model=ApiResponse[AuditLogListDto], summary="查询操作审计日志")
def list_audit_logs(
    db: Db,
    _: AuditReader,
    target_type: str | None = None,
    target_id: int | None = None,
    operator_role: str | None = None,
    operation_type: str | None = None,
    result_status: str | None = None,
    start_time: datetime | None = None,
    end_time: datetime | None = None,
    cursor: int | None = Query(default=None, gt=0),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict:
    rows = audit_service.list_audit_logs(
        db,
        target_type=target_type,
        target_id=target_id,
        operator_role=operator_role,
        operation_type=operation_type,
        result_status=result_status,
        start_time=start_time,
        end_time=end_time,
        cursor=cursor,
        limit=limit,
    )
    items = [AuditLogDto.model_validate(row) for row in rows]
    next_cursor = items[-1].id if len(items) == limit else None
    return ok(AuditLogListDto(items=items, next_cursor=next_cursor))
