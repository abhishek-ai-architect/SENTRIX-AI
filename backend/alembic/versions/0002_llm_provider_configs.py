"""Multi-provider LLM configuration table

Revision ID: 0002_llm_provider_configs
Revises: 0001_initial_schema
Create Date: 2026-12-14 10:00:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = '0002_llm_provider_configs'
down_revision: Union[str, None] = '0001_initial_schema'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'llm_provider_configs',
        sa.Column('provider', sa.String(32), primary_key=True),
        sa.Column('model', sa.String(255), nullable=False),
        sa.Column('api_key_encrypted', sa.Text(), nullable=True),
        sa.Column('api_key_masked', sa.String(64), nullable=True),
        sa.Column('base_url', sa.String(512), nullable=True),
        sa.Column('is_active', sa.Boolean(), nullable=False, server_default='false'),
        sa.Column('status', sa.String(16), nullable=False, server_default='UNTESTED'),
        sa.Column('last_tested_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('last_test_latency_ms', sa.Integer(), nullable=True),
        sa.Column('last_error', sa.Text(), nullable=True),
        sa.Column('updated_by', postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index('ix_llm_provider_configs_is_active', 'llm_provider_configs', ['is_active'])
    # Guarantee a single active provider at the database level.
    op.create_index(
        'uq_llm_provider_configs_single_active',
        'llm_provider_configs',
        ['is_active'],
        unique=True,
        postgresql_where=sa.text('is_active'),
    )


def downgrade() -> None:
    op.drop_index('uq_llm_provider_configs_single_active', table_name='llm_provider_configs')
    op.drop_index('ix_llm_provider_configs_is_active', table_name='llm_provider_configs')
    op.drop_table('llm_provider_configs')
