"""操作审计查询响应模型。"""
from datetime import datetime

from pydantic import BaseModel, ConfigDict


class AuditLogDto(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    trace_id: str
    operator_id: int
    operator_name: str
    operator_role: str
    operation_type: str
    target_type: str
    target_id: int
    target_no: str
    before_data: dict
    after_data: dict
    diff_summary: str
    result_status: str
    error_message: str
    client_ip: str
    occurred_at: datetime


class AuditLogListDto(BaseModel):
    items: list[AuditLogDto]
    next_cursor: int | None = None
