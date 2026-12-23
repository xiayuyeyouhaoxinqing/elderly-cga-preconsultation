"""报告导出任务。

以已签署报告版本为输入，幂等创建、行锁领取、失败重试；P0 只落状态机，
PDF 生成在 B4 接入。
"""
from datetime import datetime

from sqlalchemy import (
    BigInteger, CheckConstraint, DateTime, ForeignKey, Index, Integer, String, Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, BusinessBaseMixin


class ReportExportJob(BusinessBaseMixin, Base):
    """报告导出任务。"""

    __tablename__ = "export_job"

    job_no: Mapped[str] = mapped_column(String(64), nullable=False)
    report_revision_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("assessment_report_revision.id", ondelete="RESTRICT"), nullable=False,
    )
    task_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("care_task.id", ondelete="RESTRICT"), nullable=False,
    )
    export_type: Mapped[str] = mapped_column(String(16), nullable=False, default="pdf", server_default="pdf")
    idempotency_key: Mapped[str] = mapped_column(String(160), nullable=False)
    state: Mapped[str] = mapped_column(String(16), nullable=False, default="pending", server_default="pending")
    requested_by_staff_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("staff_account.id", ondelete="RESTRICT"), nullable=False,
    )
    attempt_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    max_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=3, server_default="3")
    file_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("protected_file.id", ondelete="RESTRICT"), nullable=True,
    )
    error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        UniqueConstraint("job_no", name="uq_export_job_job_no"),
        UniqueConstraint("idempotency_key", name="uq_export_job_idempotency_key"),
        CheckConstraint("attempt_count >= 0", name="ck_export_job_attempt_count"),
        CheckConstraint("max_attempts > 0", name="ck_export_job_max_attempts"),
        Index("idx_export_job_revision_state", "report_revision_id", "state"),
        Index("idx_export_job_task_state", "task_id", "state"),
        Index("idx_export_job_state_update", "state", "update_time"),
    )
