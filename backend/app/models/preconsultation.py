"""任务级预问诊自述及核验的追加版本。"""

from sqlalchemy import BigInteger, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, BusinessBaseMixin


class PreconsultationRevision(BusinessBaseMixin, Base):
    __tablename__ = "preconsultation_revision"

    task_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("care_task.id", ondelete="RESTRICT"), nullable=False,
    )
    revision_no: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    content: Mapped[dict] = mapped_column(JSONB, nullable=False)
    sources: Mapped[dict] = mapped_column(JSONB, nullable=False)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    actor_name: Mapped[str] = mapped_column(String(128), nullable=False)
    request_id: Mapped[str] = mapped_column(String(64), nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)

    __table_args__ = (
        UniqueConstraint("task_id", "revision_no", name="uq_preconsultation_revision"),
        UniqueConstraint("task_id", "request_id", name="uq_preconsultation_request"),
        Index("idx_preconsultation_task", "task_id", "deleted"),
    )
