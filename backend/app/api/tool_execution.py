"""工具执行契约与责任职工只读回放。"""
from typing import Annotated
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session
from app.api.dependencies import require_scale_reader, require_staff
from app.models.base import get_db
from app.models.staff_account import StaffAccount
from app.schemas.response import ApiResponse, ok
from app.schemas.tool_execution import ExecutionContract, ToolResult
from app.services import tool_execution_service as service

router = APIRouter(prefix='/api', tags=['tool-execution'])
DbSession = Annotated[Session, Depends(get_db)]

@router.get('/standard-tools/execution-contract', response_model=ApiResponse[ExecutionContract])
def contract(staff: Annotated[StaffAccount, Depends(require_scale_reader)]):
    return ok(service.execution_contract())

@router.get('/tasks/{task_ref}/tool-results', response_model=ApiResponse[list[ToolResult]])
def results(task_ref: str, db: DbSession, staff: Annotated[StaffAccount, Depends(require_staff)]):
    return ok(service.read_results(db, task_ref, staff))

@router.get('/tasks/{task_ref}/tool-results/{instance_id}', response_model=ApiResponse[ToolResult])
def result(task_ref: str, instance_id: int, db: DbSession,
           staff: Annotated[StaffAccount, Depends(require_staff)],
           submission_id: Annotated[int | None, Query(gt=0)] = None):
    return ok(service.read_results(db, task_ref, staff, instance_id, submission_id)[0])
