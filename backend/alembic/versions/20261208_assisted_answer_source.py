"""为评估提交记录协助授权来源。"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261208_assisted_answer_source"
down_revision: str | Sequence[str] | None = "20260826_outpatient_assistance"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """新增提交来源字段，历史提交保持为空表示未使用代答。"""
    op.add_column(
        "assessment_submission",
        sa.Column(
            "assistance_authorization_id",
            sa.BigInteger(),
            nullable=True,
            comment="代答来源的协助授权ID，本人作答时为空",
        ),
    )
    op.create_foreign_key(
        "fk_assessment_submission_assistance_authorization",
        "assessment_submission",
        "patient_assistance_authorization",
        ["assistance_authorization_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        "idx_submission_assistance",
        "assessment_submission",
        ["assistance_authorization_id"],
    )


def downgrade() -> None:
    """回滚来源字段。"""
    op.drop_index("idx_submission_assistance", table_name="assessment_submission")
    op.drop_constraint(
        "fk_assessment_submission_assistance_authorization",
        "assessment_submission",
        type_="foreignkey",
    )
    op.drop_column("assessment_submission", "assistance_authorization_id")