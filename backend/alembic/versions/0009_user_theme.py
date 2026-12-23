"""Per-user colour theme: system (follow the OS), light or dark

Revision ID: 0009_user_theme
Revises: 0008_recipient_severities
Create Date: 2026-12-23 12:00:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = '0009_user_theme'
down_revision: Union[str, None] = '0008_recipient_severities'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('users', sa.Column('theme', sa.String(length=8), nullable=False, server_default='system'))


def downgrade() -> None:
    op.drop_column('users', 'theme')
