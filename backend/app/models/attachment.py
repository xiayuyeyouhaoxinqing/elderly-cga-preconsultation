"""受保护文件元数据。

文件本体存放在受控存储目录，数据库只保存元数据与授权范围；
访问必须经服务层鉴权，不提供公开静态 URL。
"""
from sqlalchemy import BigInteger, CheckConstraint, ForeignKey, Index, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, BusinessBaseMixin


class ProtectedFile(BusinessBaseMixin, Base):
    """受保护文件元数据。"""

    __tablename__ = "protected_file"

    file_no: Mapped[str] = mapped_column(String(64), nullable=False)
    storage_key: Mapped[str] = mapped_column(String(255), nullable=False)
    original_name: Mapped[str] = mapped_column(String(255), nullable=False)
    media_type: Mapped[str] = mapped_column(String(128), nullable=False)
    byte_size: Mapped[int] = mapped_column(BigInteger, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    task_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("care_task.id", ondelete="RESTRICT"), nullable=True,
    )
    patient_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("patient.id", ondelete="RESTRICT"), nullable=True,
    )
    uploader_type: Mapped[str] = mapped_column(String(16), nullable=False)
    uploader_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    access_scope: Mapped[str] = mapped_column(String(24), nullable=False, default="task", server_default="task")
    request_key: Mapped[str | None] = mapped_column(String(128))
    request_hash: Mapped[str | None] = mapped_column(String(64))

    __table_args__ = (
        UniqueConstraint("file_no", name="uq_protected_file_file_no"),
        UniqueConstraint("storage_key", name="uq_protected_file_storage_key"),
        UniqueConstraint("task_id", "request_key", name="uq_protected_file_task_request"),
        CheckConstraint("byte_size > 0", name="ck_protected_file_size"),
        Index("idx_protected_file_task", "task_id", "category"),
        Index("idx_protected_file_patient", "patient_id"),
    )
