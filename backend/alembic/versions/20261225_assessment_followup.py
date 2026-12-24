"""干预计划版本和复评批次。"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "20261225_assessment_followup"
down_revision = "20261224_assessment_workflow"
branch_labels = None
depends_on = None


def _common():
    return (
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("task_id", sa.BigInteger(), sa.ForeignKey("care_task.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("creator", sa.String(64)),
        sa.Column("updator", sa.String(64)),
        sa.Column("create_time", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("update_time", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("deleted", sa.Integer(), server_default="0", nullable=False),
    )


def upgrade():
    op.create_table(
        "intervention_plan_version", *_common(),
        sa.Column("previous_version_id", sa.BigInteger(),
                  sa.ForeignKey("intervention_plan_version.id", ondelete="RESTRICT")),
        sa.Column("plan_no", sa.String(64), nullable=False),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("lock_version", sa.Integer(), nullable=False),
        sa.Column("state", sa.String(24), nullable=False),
        sa.Column("content", JSONB(), nullable=False),
        sa.Column("lifecycle", JSONB(), nullable=False),
        sa.UniqueConstraint("task_id", "version_no", name="uq_intervention_plan_version"),
    )
    op.create_table(
        "reassessment_batch", *_common(),
        sa.Column("collection_task_id", sa.BigInteger(), sa.ForeignKey("care_task.id", ondelete="RESTRICT"),
                  nullable=False, unique=True),
        sa.Column("source_plan_version_id", sa.BigInteger(),
                  sa.ForeignKey("intervention_plan_version.id", ondelete="RESTRICT")),
        sa.Column("scheduled_date", sa.Date(), nullable=False),
        sa.Column("tools", JSONB(), nullable=False),
        sa.Column("operator", JSONB(), nullable=False),
        sa.Column("request_key", sa.String(128), nullable=False),
        sa.Column("request_hash", sa.String(64), nullable=False),
        sa.UniqueConstraint("task_id", "request_key", name="uq_reassessment_request"),
    )


def downgrade():
    op.drop_table("reassessment_batch")
    op.drop_table("intervention_plan_version")
