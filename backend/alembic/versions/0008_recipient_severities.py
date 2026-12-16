"""Per-recipient alert priorities: which severities each alert address receives

Revision ID: 0008_recipient_severities
Revises: 0007_notification_rules
Create Date: 2026-12-16 12:00:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision: str = '0008_recipient_severities'
down_revision: Union[str, None] = '0007_notification_rules'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('email_settings', sa.Column('recipient_severities', JSONB, nullable=True))


def downgrade() -> None:
    op.drop_column('email_settings', 'recipient_severities')
