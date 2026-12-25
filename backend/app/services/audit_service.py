"""操作审计服务。

只追加、不修改不删除；记录与业务写入在同一事务中提交，由调用方控制 commit。
"""
from __future__ import annotations

import json
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.audit import OperationAuditLog

MAX_LIST_LIMIT = 200


def _clip(value: object | None, size: int) -> str:
    return str(value)[:size] if value is not None else ""


def _json_safe(value: object | None) -> dict:
    """把审计前后数据收敛为可 JSON 序列化的对象，避免非序列化值阻塞业务提交。"""
    if not isinstance(value, dict):
        value = {}
    return json.loads(json.dumps(value, ensure_ascii=False, default=str))


def record_audit(
    db: Session,
    *,
    operation_type: str,
    target_type: str,
    target_id: int = 0,
    target_no: str = "",
    operator_id: int = 0,
    operator_name: str = "",
    operator_role: str = "",
    trace_id: str = "",
    before_data: dict | None = None,
    after_data: dict | None = None,
    diff_summary: str = "",
    result_status: str = "success",
    error_message: str = "",
    client_ip: str = "",
    user_agent: str = "",
) -> OperationAuditLog:
    """追加一条审计日志；不在此处 commit，调用方与业务写入一并提交。"""
    name = _clip(operator_name, 128)
    row = OperationAuditLog(
        trace_id=_clip(trace_id, 128),
        operator_id=int(operator_id or 0),
        operator_name=name,
        operator_role=_clip(operator_role, 64),
        operation_type=_clip(operation_type, 64),
        target_type=_clip(target_type, 64),
        target_id=int(target_id or 0),
        target_no=_clip(target_no, 64),
        before_data=_json_safe(before_data),
        after_data=_json_safe(after_data),
        diff_summary=_clip(diff_summary, 65535),
        result_status=_clip(result_status, 32),
        error_message=_clip(error_message, 65535),
        client_ip=_clip(client_ip, 64),
        user_agent=_clip(user_agent, 500),
        creator=name[:64] or _clip(operator_role, 64),
        updator=name[:64] or _clip(operator_role, 64),
    )
    db.add(row)
    return row


def list_audit_logs(
    db: Session,
    *,
    target_type: str | None = None,
    target_id: int | None = None,
    operator_role: str | None = None,
    operation_type: str | None = None,
    result_status: str | None = None,
    start_time: datetime | None = None,
    end_time: datetime | None = None,
    cursor: int | None = None,
    limit: int = 50,
) -> list[OperationAuditLog]:
    """按条件倒序查询审计日志；cursor 为上一页最后一条 id。"""
    stmt = select(OperationAuditLog).where(OperationAuditLog.deleted == 0)
    if target_type:
        stmt = stmt.where(OperationAuditLog.target_type == target_type)
    if target_id is not None:
        stmt = stmt.where(OperationAuditLog.target_id == target_id)
    if operator_role:
        stmt = stmt.where(OperationAuditLog.operator_role == operator_role)
    if operation_type:
        stmt = stmt.where(OperationAuditLog.operation_type == operation_type)
    if result_status:
        stmt = stmt.where(OperationAuditLog.result_status == result_status)
    if start_time is not None:
        stmt = stmt.where(OperationAuditLog.occurred_at >= start_time)
    if end_time is not None:
        stmt = stmt.where(OperationAuditLog.occurred_at <= end_time)
    if cursor is not None:
        stmt = stmt.where(OperationAuditLog.id < cursor)
    size = max(1, min(int(limit), MAX_LIST_LIMIT))
    return list(db.scalars(stmt.order_by(OperationAuditLog.id.desc()).limit(size)))
