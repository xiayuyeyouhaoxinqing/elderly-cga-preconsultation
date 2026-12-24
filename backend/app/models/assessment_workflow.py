"""版本化的评估路径及现场记录。"""

from datetime import datetime

from sqlalchemy import BigInteger, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, BusinessBaseMixin


class AssessmentPathRevision(BusinessBaseMixin, Base):
    __tablename__ = "assessment_path_revision"
    __table_args__ = (
        UniqueConstraint("task_id", "version_no", name="uq_assessment_path_version"),
        UniqueConstraint("task_id", "request_key", name="uq_assessment_path_request"),
    )

    task_id: Mapped[int] = mapped_column(ForeignKey("care_task.id", ondelete="RESTRICT"))
    version_no: Mapped[int] = mapped_column(Integer)
    contract_hash: Mapped[str] = mapped_column(String(64))
    screening_revision_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("assessment_path_revision.id", ondelete="RESTRICT"),
    )
    snapshot: Mapped[dict] = mapped_column(JSONB)
    request_key: Mapped[str] = mapped_column(String(128))
    request_hash: Mapped[str] = mapped_column(String(64))


class AssessmentFieldRevision(BusinessBaseMixin, Base):
    __tablename__ = "assessment_field_revision"
    __table_args__ = (
        UniqueConstraint("record_no", "version_no", name="uq_assessment_field_version"),
        UniqueConstraint("task_id", "request_key", name="uq_assessment_field_request"),
    )

    task_id: Mapped[int] = mapped_column(ForeignKey("care_task.id", ondelete="RESTRICT"))
    record_no: Mapped[str] = mapped_column(String(64))
    tool_code: Mapped[str] = mapped_column(String(16))
    version_no: Mapped[int] = mapped_column(Integer)
    state: Mapped[str] = mapped_column(String(16))
    payload: Mapped[dict] = mapped_column(JSONB)
    restrictions: Mapped[list[str]] = mapped_column(JSONB)
    evidence_refs: Mapped[list[dict]] = mapped_column(JSONB)
    operator: Mapped[dict] = mapped_column(JSONB)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    content_hash: Mapped[str] = mapped_column(String(64))
    decision_note: Mapped[str | None] = mapped_column(Text)
    request_key: Mapped[str] = mapped_column(String(128))
    request_hash: Mapped[str] = mapped_column(String(64))
