"""综合评估报告版本、分派与签署。"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "20261218_report_revision"
down_revision = "20261216_scale_release"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "assessment_report_revision",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("task_id", sa.BigInteger(), sa.ForeignKey("care_task.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("previous_revision_id", sa.BigInteger(), sa.ForeignKey("assessment_report_revision.id", ondelete="RESTRICT")),
        sa.Column("report_snapshot", JSONB(), nullable=False),
        sa.Column("content_hash", sa.String(64), nullable=False),
        sa.Column("created_by_staff_id", sa.BigInteger(), sa.ForeignKey("staff_account.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("reviewer_staff_id", sa.BigInteger(), sa.ForeignKey("staff_account.id", ondelete="RESTRICT")),
        sa.Column("state", sa.String(24), nullable=False),
        sa.Column("submitted_at", sa.DateTime(timezone=True)),
        sa.Column("decision_note", sa.Text()),
        sa.Column("decided_at", sa.DateTime(timezone=True)),
        sa.Column("signed_staff_no", sa.String(64)),
        sa.Column("signed_staff_name", sa.String(128)),
        sa.Column("creator", sa.String(64)),
        sa.Column("updator", sa.String(64)),
        sa.Column("create_time", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("update_time", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("deleted", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.UniqueConstraint("task_id", "version_no", name="uq_assessment_report_revision"),
    )
    op.create_index("idx_report_revision_reviewer", "assessment_report_revision", ["reviewer_staff_id", "state", "id"])


def downgrade():
    op.drop_table("assessment_report_revision")
