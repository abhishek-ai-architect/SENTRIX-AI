"""Email notification rules (per severity and per threat) and richer delivery records

Revision ID: 0007_notification_rules
Revises: 0006_assistant_reports_email
Create Date: 2026-12-15 20:00:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision: str = '0007_notification_rules'
down_revision: Union[str, None] = '0006_assistant_reports_email'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('email_settings', sa.Column('rules', JSONB, nullable=True))
    op.add_column('notification_deliveries', sa.Column('threat_key', sa.String(128), nullable=True))
    op.add_column('notification_deliveries', sa.Column('threat_name', sa.String(255), nullable=True))
    op.add_column('notification_deliveries', sa.Column('rule', sa.Text(), nullable=True))
    op.create_index('ix_notification_deliveries_threat_key', 'notification_deliveries', ['threat_key'])
    op.create_index('ix_notification_deliveries_created_at', 'notification_deliveries', ['created_at'])


def downgrade() -> None:
    op.drop_index('ix_notification_deliveries_created_at', table_name='notification_deliveries')
    op.drop_index('ix_notification_deliveries_threat_key', table_name='notification_deliveries')
    op.drop_column('notification_deliveries', 'rule')
    op.drop_column('notification_deliveries', 'threat_name')
    op.drop_column('notification_deliveries', 'threat_key')
    op.drop_column('email_settings', 'rules')
