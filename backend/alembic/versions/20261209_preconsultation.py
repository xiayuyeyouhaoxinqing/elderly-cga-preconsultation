"""保存预问诊及核验的历史版本。"""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB
from alembic import op

revision = "20261209_preconsultation"
down_revision = "20261208_assisted_answer_source"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "preconsultation_revision",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("task_id", sa.BigInteger(), sa.ForeignKey("care_task.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("revision_no", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("content", JSONB(), nullable=False),
        sa.Column("sources", JSONB(), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("actor_name", sa.String(128), nullable=False),
        sa.Column("request_id", sa.String(64), nullable=False),
        sa.Column("request_hash", sa.String(64), nullable=False),
        sa.Column("creator", sa.String(64), nullable=True),
        sa.Column("updator", sa.String(64), nullable=True),
        sa.Column("create_time", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("update_time", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("deleted", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.UniqueConstraint("task_id", "revision_no", name="uq_preconsultation_revision"),
        sa.UniqueConstraint("task_id", "request_id", name="uq_preconsultation_request"),
    )
    op.create_index("idx_preconsultation_task", "preconsultation_revision", ["task_id", "deleted"])


def downgrade() -> None:
    op.drop_table("preconsultation_revision")
