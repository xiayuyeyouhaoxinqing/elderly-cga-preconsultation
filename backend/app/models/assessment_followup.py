"""干预计划修订和独立复评批次。"""
from datetime import date

from sqlalchemy import Date, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, BusinessBaseMixin


class InterventionPlanVersion(BusinessBaseMixin, Base):
    __tablename__ = "intervention_plan_version"
    __table_args__ = (UniqueConstraint("task_id", "version_no", name="uq_intervention_plan_version"),)

    task_id: Mapped[int] = mapped_column(ForeignKey("care_task.id", ondelete="RESTRICT"))
    previous_version_id: Mapped[int | None] = mapped_column(
        ForeignKey("intervention_plan_version.id", ondelete="RESTRICT"),
    )
    plan_no: Mapped[str] = mapped_column(String(64))
    version_no: Mapped[int] = mapped_column(Integer)
    lock_version: Mapped[int] = mapped_column(Integer)
    state: Mapped[str] = mapped_column(String(24))
    content: Mapped[dict] = mapped_column(JSONB)
    lifecycle: Mapped[dict] = mapped_column(JSONB)


class ReassessmentBatch(BusinessBaseMixin, Base):
    __tablename__ = "reassessment_batch"
    __table_args__ = (UniqueConstraint("task_id", "request_key", name="uq_reassessment_request"),)

    task_id: Mapped[int] = mapped_column(ForeignKey("care_task.id", ondelete="RESTRICT"))
    collection_task_id: Mapped[int] = mapped_column(ForeignKey("care_task.id", ondelete="RESTRICT"), unique=True)
    source_plan_version_id: Mapped[int | None] = mapped_column(
        ForeignKey("intervention_plan_version.id", ondelete="RESTRICT"),
    )
    scheduled_date: Mapped[date] = mapped_column(Date)
    tools: Mapped[dict] = mapped_column(JSONB)
    operator: Mapped[dict] = mapped_column(JSONB)
    request_key: Mapped[str] = mapped_column(String(128))
    request_hash: Mapped[str] = mapped_column(String(64))
