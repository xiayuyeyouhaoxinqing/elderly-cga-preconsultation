"""操作审计日志（只追加）。

业务表的关键操作与临床数据导出/下载写入本表；不提供更新、删除接口。
"""
from datetime import UTC, datetime

from sqlalchemy import BigInteger, DateTime, Index, String, Text, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, BusinessBaseMixin


class OperationAuditLog(BusinessBaseMixin, Base):
    """全域操作审计日志。"""

    __tablename__ = "operation_audit_log"

    trace_id: Mapped[str] = mapped_column(String(128), nullable=False, default="", server_default="")
    operator_id: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=0, server_default="0",
        comment="按 operator_role 解释：staff→staff_account.id，patient→patient.id，system→0",
    )
    operator_name: Mapped[str] = mapped_column(String(128), nullable=False, default="", server_default="")
    operator_role: Mapped[str] = mapped_column(String(64), nullable=False, default="", server_default="")
    operation_type: Mapped[str] = mapped_column(String(64), nullable=False)
    target_type: Mapped[str] = mapped_column(String(64), nullable=False, default="", server_default="")
    target_id: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0, server_default="0")
    target_no: Mapped[str] = mapped_column(String(64), nullable=False, default="", server_default="")
    before_data: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    after_data: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    diff_summary: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    result_status: Mapped[str] = mapped_column(String(32), nullable=False, default="success", server_default="success")
    error_message: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    client_ip: Mapped[str] = mapped_column(String(64), nullable=False, default="", server_default="")
    user_agent: Mapped[str] = mapped_column(String(500), nullable=False, default="", server_default="")
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False,
        default=lambda: datetime.now(UTC), server_default=func.now(),
    )

    __table_args__ = (
        Index("ix_audit_log_operator", "operator_id", "occurred_at"),
        Index("ix_audit_log_target", "target_type", "target_id"),
        Index("ix_audit_log_trace", "trace_id"),
    )
