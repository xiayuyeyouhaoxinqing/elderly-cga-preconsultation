"""量表HTTP上传归属与临床审核事件。"""
from alembic import op
import sqlalchemy as sa

revision = '20261216_scale_release'
down_revision = '20261209_merge_intake_return'
branch_labels = None
depends_on = None


def upgrade():
    op.add_column('assessment_scale_version', sa.Column('upload_staff_id', sa.BigInteger(), nullable=True))
    op.create_foreign_key('fk_scale_version_upload_staff', 'assessment_scale_version', 'staff_account', ['upload_staff_id'], ['id'], ondelete='RESTRICT')
    op.create_table('assessment_scale_release_event',
        sa.Column('id', sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column('scale_version_id', sa.BigInteger(), sa.ForeignKey('assessment_scale_version.id', ondelete='RESTRICT'), nullable=False),
        sa.Column('action', sa.String(16), nullable=False),
        sa.Column('operator_id', sa.BigInteger(), sa.ForeignKey('staff_account.id', ondelete='RESTRICT'), nullable=False),
        sa.Column('operator_role', sa.String(32), nullable=False),
        sa.Column('previous_status', sa.String(32)),
        sa.Column('current_status', sa.String(32), nullable=False),
        sa.Column('content_hash', sa.String(128), nullable=False),
        sa.Column('comment', sa.Text(), nullable=False),
        sa.Column('creator', sa.String(64)), sa.Column('updator', sa.String(64)),
        sa.Column('create_time', sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column('update_time', sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column('deleted', sa.Integer(), nullable=False, server_default=sa.text('0')),
    )
    op.create_index('idx_scale_release_version_event', 'assessment_scale_release_event', ['scale_version_id', 'id'])


def downgrade():
    op.drop_table('assessment_scale_release_event')
    op.drop_constraint('fk_scale_version_upload_staff', 'assessment_scale_version', type_='foreignkey')
    op.drop_column('assessment_scale_version', 'upload_staff_id')
