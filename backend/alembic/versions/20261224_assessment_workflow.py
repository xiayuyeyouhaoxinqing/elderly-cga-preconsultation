"""P1 评估路径、现场记录和现场附件重试约束。"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "20261224_assessment_workflow"
down_revision = "20261223_consent_document_config"
branch_labels = None
depends_on = None


def _version_columns():
    return (
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("task_id", sa.BigInteger(), sa.ForeignKey("care_task.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("request_key", sa.String(128), nullable=False),
        sa.Column("request_hash", sa.String(64), nullable=False),
        sa.Column("creator", sa.String(64)),
        sa.Column("updator", sa.String(64)),
        sa.Column("create_time", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("update_time", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("deleted", sa.Integer(), server_default="0", nullable=False),
    )


def upgrade():
    op.create_table(
        "assessment_path_revision",
        *_version_columns(),
        sa.Column("contract_hash", sa.String(64), nullable=False),
        sa.Column(
            "screening_revision_id", sa.BigInteger(),
            sa.ForeignKey("assessment_path_revision.id", ondelete="RESTRICT"),
        ),
        sa.Column("snapshot", JSONB(), nullable=False),
        sa.UniqueConstraint("task_id", "version_no", name="uq_assessment_path_version"),
        sa.UniqueConstraint("task_id", "request_key", name="uq_assessment_path_request"),
    )
    op.create_table(
        "assessment_field_revision",
        *_version_columns(),
        sa.Column("record_no", sa.String(64), nullable=False),
        sa.Column("tool_code", sa.String(16), nullable=False),
        sa.Column("state", sa.String(16), nullable=False),
        sa.Column("payload", JSONB(), nullable=False),
        sa.Column("restrictions", JSONB(), nullable=False),
        sa.Column("evidence_refs", JSONB(), nullable=False),
        sa.Column("operator", JSONB(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("content_hash", sa.String(64), nullable=False),
        sa.Column("decision_note", sa.Text()),
        sa.UniqueConstraint("record_no", "version_no", name="uq_assessment_field_version"),
        sa.UniqueConstraint("task_id", "request_key", name="uq_assessment_field_request"),
    )
    op.add_column("protected_file", sa.Column("request_key", sa.String(128)))
    op.add_column("protected_file", sa.Column("request_hash", sa.String(64)))
    op.create_unique_constraint(
        "uq_protected_file_task_request", "protected_file", ["task_id", "request_key"],
    )


def downgrade():
    op.drop_constraint("uq_protected_file_task_request", "protected_file", type_="unique")
    op.drop_column("protected_file", "request_hash")
    op.drop_column("protected_file", "request_key")
    op.drop_table("assessment_field_revision")
    op.drop_table("assessment_path_revision")
