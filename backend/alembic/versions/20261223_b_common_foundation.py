"""B 方 P0 公共底座：操作审计、受保护文件、报告导出任务。"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "20261223_b_common_foundation"
down_revision = "20261218_report_revision"
branch_labels = None
depends_on = None


def _business_columns():
    return [
        sa.Column("creator", sa.String(64), nullable=True),
        sa.Column("updator", sa.String(64), nullable=True),
        sa.Column("create_time", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("update_time", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("deleted", sa.Integer(), nullable=False, server_default=sa.text("0")),
    ]


def upgrade():
    op.create_table(
        "operation_audit_log",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("trace_id", sa.String(128), nullable=False, server_default=""),
        sa.Column("operator_id", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("operator_name", sa.String(128), nullable=False, server_default=""),
        sa.Column("operator_role", sa.String(64), nullable=False, server_default=""),
        sa.Column("operation_type", sa.String(64), nullable=False),
        sa.Column("target_type", sa.String(64), nullable=False, server_default=""),
        sa.Column("target_id", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("target_no", sa.String(64), nullable=False, server_default=""),
        sa.Column("before_data", JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("after_data", JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("diff_summary", sa.Text(), nullable=False, server_default=""),
        sa.Column("result_status", sa.String(32), nullable=False, server_default="success"),
        sa.Column("error_message", sa.Text(), nullable=False, server_default=""),
        sa.Column("client_ip", sa.String(64), nullable=False, server_default=""),
        sa.Column("user_agent", sa.String(500), nullable=False, server_default=""),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        *_business_columns(),
    )
    op.create_index("ix_audit_log_operator", "operation_audit_log", ["operator_id", "occurred_at"])
    op.create_index("ix_audit_log_target", "operation_audit_log", ["target_type", "target_id"])
    op.create_index("ix_audit_log_trace", "operation_audit_log", ["trace_id"])

    op.create_table(
        "protected_file",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("file_no", sa.String(64), nullable=False),
        sa.Column("storage_key", sa.String(255), nullable=False),
        sa.Column("original_name", sa.String(255), nullable=False),
        sa.Column("media_type", sa.String(128), nullable=False),
        sa.Column("byte_size", sa.BigInteger(), nullable=False),
        sa.Column("sha256", sa.String(64), nullable=False),
        sa.Column("category", sa.String(32), nullable=False),
        sa.Column("task_id", sa.BigInteger(), sa.ForeignKey("care_task.id", ondelete="RESTRICT"), nullable=True),
        sa.Column("patient_id", sa.BigInteger(), sa.ForeignKey("patient.id", ondelete="RESTRICT"), nullable=True),
        sa.Column("uploader_type", sa.String(16), nullable=False),
        sa.Column("uploader_id", sa.BigInteger(), nullable=True),
        sa.Column("access_scope", sa.String(24), nullable=False, server_default="task"),
        *_business_columns(),
        sa.UniqueConstraint("file_no", name="uq_protected_file_file_no"),
        sa.UniqueConstraint("storage_key", name="uq_protected_file_storage_key"),
        sa.CheckConstraint("byte_size > 0", name="ck_protected_file_size"),
    )
    op.create_index("idx_protected_file_task", "protected_file", ["task_id", "category"])
    op.create_index("idx_protected_file_patient", "protected_file", ["patient_id"])

    op.create_table(
        "export_job",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("job_no", sa.String(64), nullable=False),
        sa.Column(
            "report_revision_id", sa.BigInteger(),
            sa.ForeignKey("assessment_report_revision.id", ondelete="RESTRICT"), nullable=False,
        ),
        sa.Column("task_id", sa.BigInteger(), sa.ForeignKey("care_task.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("export_type", sa.String(16), nullable=False, server_default="pdf"),
        sa.Column("idempotency_key", sa.String(160), nullable=False),
        sa.Column("state", sa.String(16), nullable=False, server_default="pending"),
        sa.Column(
            "requested_by_staff_id", sa.BigInteger(),
            sa.ForeignKey("staff_account.id", ondelete="RESTRICT"), nullable=False,
        ),
        sa.Column("attempt_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("max_attempts", sa.Integer(), nullable=False, server_default="3"),
        sa.Column("file_id", sa.BigInteger(), sa.ForeignKey("protected_file.id", ondelete="RESTRICT"), nullable=True),
        sa.Column("error_code", sa.String(64), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        *_business_columns(),
        sa.UniqueConstraint("job_no", name="uq_export_job_job_no"),
        sa.UniqueConstraint("idempotency_key", name="uq_export_job_idempotency_key"),
        sa.CheckConstraint("attempt_count >= 0", name="ck_export_job_attempt_count"),
        sa.CheckConstraint("max_attempts > 0", name="ck_export_job_max_attempts"),
    )
    op.create_index("idx_export_job_revision_state", "export_job", ["report_revision_id", "state"])
    op.create_index("idx_export_job_task_state", "export_job", ["task_id", "state"])
    op.create_index("idx_export_job_state_update", "export_job", ["state", "update_time"])


def downgrade():
    op.drop_table("export_job")
    op.drop_table("protected_file")
    op.drop_table("operation_audit_log")
