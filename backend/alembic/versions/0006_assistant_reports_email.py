"""Generative-UI chat blocks, automatic attack reports and email notifications

Revision ID: 0006_assistant_reports_email
Revises: 0005_threat_emulation
Create Date: 2026-12-15 18:00:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision: str = '0006_assistant_reports_email'
down_revision: Union[str, None] = '0005_threat_emulation'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('chat_messages', sa.Column('blocks', JSONB, nullable=True))
    op.add_column('chat_messages', sa.Column('meta', JSONB, nullable=True))

    op.add_column('reports', sa.Column('source', sa.String(16), nullable=False, server_default='MANUAL'))
    op.add_column('reports', sa.Column('severity', sa.String(16), nullable=True))
    op.add_column('reports', sa.Column('status', sa.String(32), nullable=True))
    op.add_column('reports', sa.Column('threat_key', sa.String(64), nullable=True))
    op.add_column('reports', sa.Column('threat_name', sa.String(255), nullable=True))
    op.add_column('reports', sa.Column('source_ips', JSONB, nullable=True))
    op.add_column('reports', sa.Column('event_count', sa.Integer, nullable=False, server_default='0'))
    op.add_column('reports', sa.Column('first_seen', sa.DateTime(timezone=True), nullable=True))
    op.add_column('reports', sa.Column('last_seen', sa.DateTime(timezone=True), nullable=True))
    op.add_column('reports', sa.Column('data_json', JSONB, nullable=True))
    op.add_column('reports', sa.Column('updated_at', sa.DateTime(timezone=True), nullable=True))
    for col in ('source', 'severity', 'threat_key', 'first_seen', 'last_seen'):
        op.create_index(f'ix_reports_{col}', 'reports', [col])

    op.create_table(
        'email_settings',
        sa.Column('id', sa.String(16), primary_key=True),
        sa.Column('host', sa.String(255), nullable=False),
        sa.Column('port', sa.Integer, nullable=False),
        sa.Column('security', sa.String(16), nullable=False, server_default='STARTTLS'),
        sa.Column('username', sa.String(255), nullable=True),
        sa.Column('password_encrypted', sa.Text, nullable=True),
        sa.Column('from_email', sa.String(255), nullable=False),
        sa.Column('from_name', sa.String(128), nullable=False, server_default='SENTRIX AI'),
        sa.Column('recipients', JSONB, nullable=False, server_default='[]'),
        sa.Column('alert_severities', JSONB, nullable=False, server_default='["CRITICAL", "HIGH"]'),
        sa.Column('enabled', sa.Boolean, nullable=False, server_default=sa.true()),
        sa.Column('last_test_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('last_test_ok', sa.Boolean, nullable=False, server_default=sa.false()),
        sa.Column('last_error', sa.Text, nullable=True),
        sa.Column('updated_by', sa.String(64), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        'notification_deliveries',
        sa.Column('id', sa.String(36), primary_key=True),
        sa.Column('incident_id', sa.String(32), nullable=False),
        sa.Column('kind', sa.String(32), nullable=False, server_default='INCIDENT_ALERT'),
        sa.Column('severity', sa.String(16), nullable=False),
        sa.Column('status', sa.String(16), nullable=False),
        sa.Column('recipients', JSONB, nullable=False, server_default='[]'),
        sa.Column('error', sa.Text, nullable=True),
        sa.Column('details', JSONB, nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint('incident_id', 'kind', 'severity', name='uq_notification_once'),
    )
    op.create_index('ix_notification_deliveries_incident_id', 'notification_deliveries', ['incident_id'])


def downgrade() -> None:
    op.drop_index('ix_notification_deliveries_incident_id', table_name='notification_deliveries')
    op.drop_table('notification_deliveries')
    op.drop_table('email_settings')
    for col in ('source', 'severity', 'threat_key', 'first_seen', 'last_seen'):
        op.drop_index(f'ix_reports_{col}', table_name='reports')
    for col in ('updated_at', 'data_json', 'last_seen', 'first_seen', 'event_count', 'source_ips', 'threat_name',
                'threat_key', 'status', 'severity', 'source'):
        op.drop_column('reports', col)
    op.drop_column('chat_messages', 'meta')
    op.drop_column('chat_messages', 'blocks')
