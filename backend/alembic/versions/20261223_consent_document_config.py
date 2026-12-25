"""B5 机构知情同意文书配置：源文件引用与临床确认状态。"""
from alembic import op
import sqlalchemy as sa

revision = "20261223_consent_document_config"
down_revision = "20261223_b_common_foundation"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "consent_document_version",
        sa.Column("source_file_id", sa.BigInteger(), nullable=True),
    )
    op.create_foreign_key(
        "fk_consent_document_version_source_file",
        "consent_document_version", "protected_file",
        ["source_file_id"], ["id"], ondelete="RESTRICT",
    )
    op.add_column(
        "consent_document_version",
        sa.Column("clinical_status", sa.String(24), nullable=False, server_default="pending_clinical"),
    )


def downgrade():
    op.drop_column("consent_document_version", "clinical_status")
    op.drop_constraint(
        "fk_consent_document_version_source_file", "consent_document_version", type_="foreignkey",
    )
    op.drop_column("consent_document_version", "source_file_id")
