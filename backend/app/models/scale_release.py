"""量表发布审计事件，只追加。"""
from sqlalchemy import BigInteger, ForeignKey, Index, String, Text
from sqlalchemy.orm import Mapped, mapped_column
from app.models.base import Base, BusinessBaseMixin


class AssessmentScaleReleaseEvent(BusinessBaseMixin, Base):
    __tablename__ = 'assessment_scale_release_event'
    scale_version_id: Mapped[int] = mapped_column(BigInteger, ForeignKey('assessment_scale_version.id', ondelete='RESTRICT'), nullable=False)
    action: Mapped[str] = mapped_column(String(16), nullable=False)
    operator_id: Mapped[int] = mapped_column(BigInteger, ForeignKey('staff_account.id', ondelete='RESTRICT'), nullable=False)
    operator_role: Mapped[str] = mapped_column(String(32), nullable=False)
    previous_status: Mapped[str | None] = mapped_column(String(32))
    current_status: Mapped[str] = mapped_column(String(32), nullable=False)
    content_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    comment: Mapped[str] = mapped_column(Text, nullable=False)
    __table_args__ = (Index('idx_scale_release_version_event', 'scale_version_id', 'id'),)
