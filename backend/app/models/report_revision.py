"""综合评估报告固定版本及系统内签署信息。"""
from datetime import datetime

from sqlalchemy import BigInteger, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, BusinessBaseMixin


class AssessmentReportRevision(BusinessBaseMixin, Base):
    __tablename__ = "assessment_report_revision"

    task_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("care_task.id", ondelete="RESTRICT"))
    version_no: Mapped[int] = mapped_column(Integer)
    previous_revision_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("assessment_report_revision.id", ondelete="RESTRICT"),
    )
    report_snapshot: Mapped[dict] = mapped_column(JSONB)
    content_hash: Mapped[str] = mapped_column(String(64))
    created_by_staff_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("staff_account.id", ondelete="RESTRICT"),
    )
    reviewer_staff_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("staff_account.id", ondelete="RESTRICT"),
    )
    state: Mapped[str] = mapped_column(String(24))
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decision_note: Mapped[str | None] = mapped_column(Text)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    signed_staff_no: Mapped[str | None] = mapped_column(String(64))
    signed_staff_name: Mapped[str | None] = mapped_column(String(128))

    __table_args__ = (
        UniqueConstraint("task_id", "version_no", name="uq_assessment_report_revision"),
        Index("idx_report_revision_reviewer", "reviewer_staff_id", "state", "id"),
    )
