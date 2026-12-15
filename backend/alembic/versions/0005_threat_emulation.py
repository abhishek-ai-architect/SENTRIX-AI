"""Threat catalogue, AI-written emulations, emulation runs and pipeline progress

Revision ID: 0005_threat_emulation
Revises: 0004_threat_patterns
Create Date: 2026-12-15 10:00:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision: str = '0005_threat_emulation'
down_revision: Union[str, None] = '0004_threat_patterns'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'threats',
        sa.Column('id', sa.String(36), primary_key=True),
        sa.Column('key', sa.String(64), nullable=False, unique=True),
        sa.Column('name', sa.String(255), nullable=False),
        sa.Column('kind', sa.String(16), nullable=False, server_default='ATTACK'),
        sa.Column('source', sa.String(16), nullable=False, server_default='LEARNED'),
        sa.Column('category', sa.String(64), nullable=False),
        sa.Column('mitre_technique', sa.String(32), nullable=True),
        sa.Column('severity', sa.String(16), nullable=False),
        sa.Column('event_type', sa.String(32), nullable=False),
        sa.Column('description', sa.Text(), nullable=False, server_default=''),
        sa.Column('triggers', JSONB, nullable=False, server_default='[]'),
        sa.Column('signatures', JSONB, nullable=False, server_default='[]'),
        sa.Column('threshold', JSONB, nullable=True),
        sa.Column('watch', JSONB, nullable=False, server_default='[]'),
        sa.Column('procedure', JSONB, nullable=False, server_default='[]'),
        sa.Column('observables', JSONB, nullable=False, server_default='{}'),
        sa.Column('evidence', JSONB, nullable=False, server_default='[]'),
        sa.Column('learned_by', sa.String(64), nullable=False, server_default='seed'),
        sa.Column('first_document_id', sa.String(36),
                  sa.ForeignKey('knowledge_documents.id', ondelete='SET NULL'), nullable=True),
        sa.Column('status', sa.String(16), nullable=False, server_default='ACTIVE'),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_threats_key', 'threats', ['key'])
    op.create_table(
        'emulations',
        sa.Column('id', sa.String(36), primary_key=True),
        sa.Column('threat_id', sa.String(36), sa.ForeignKey('threats.id', ondelete='CASCADE'), nullable=False),
        sa.Column('surface', sa.String(8), nullable=False),
        sa.Column('version', sa.Integer(), nullable=False),
        sa.Column('name', sa.String(255), nullable=False),
        sa.Column('description', sa.Text(), nullable=False, server_default=''),
        sa.Column('code', sa.Text(), nullable=False),
        sa.Column('code_sha256', sa.String(64), nullable=False),
        sa.Column('rate_per_second', sa.Float(), nullable=False, server_default='4'),
        sa.Column('status', sa.String(24), nullable=False, server_default='DRAFT'),
        sa.Column('authored_by', sa.String(96), nullable=False),
        sa.Column('change_note', sa.Text(), nullable=False, server_default=''),
        sa.Column('parent_id', sa.String(36), nullable=True),
        sa.Column('verification', JSONB, nullable=True),
        sa.Column('sample_output', JSONB, nullable=True),
        sa.Column('approved_by', sa.String(64), nullable=True),
        sa.Column('approved_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('review_note', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint('threat_id', 'surface', 'version', name='uq_emulation_version'),
    )
    op.create_index('ix_emulations_threat_id', 'emulations', ['threat_id'])
    op.create_index('ix_emulations_status', 'emulations', ['status'])
    op.create_table(
        'emulation_runs',
        sa.Column('id', sa.String(36), primary_key=True),
        sa.Column('emulation_id', sa.String(36), sa.ForeignKey('emulations.id', ondelete='CASCADE'), nullable=False),
        sa.Column('purpose', sa.String(16), nullable=False, server_default='MANUAL'),
        sa.Column('started_by', sa.String(64), nullable=True),
        sa.Column('ok', sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column('error', sa.Text(), nullable=True),
        sa.Column('records', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('score', JSONB, nullable=True),
        sa.Column('output', JSONB, nullable=True),
        sa.Column('logs', JSONB, nullable=True),
        sa.Column('duration_ms', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_emulation_runs_emulation_id', 'emulation_runs', ['emulation_id'])
    op.create_table(
        'threat_pipeline_runs',
        sa.Column('id', sa.String(36), primary_key=True),
        sa.Column('document_id', sa.String(36),
                  sa.ForeignKey('knowledge_documents.id', ondelete='CASCADE'), nullable=True),
        sa.Column('threat_id', sa.String(36), sa.ForeignKey('threats.id', ondelete='CASCADE'), nullable=True),
        sa.Column('trigger', sa.String(16), nullable=False, server_default='TRAINING'),
        sa.Column('status', sa.String(24), nullable=False, server_default='RUNNING'),
        sa.Column('stage', sa.String(32), nullable=False, server_default='DISCOVER'),
        sa.Column('steps', JSONB, nullable=False, server_default='[]'),
        sa.Column('summary', JSONB, nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_threat_pipeline_runs_document_id', 'threat_pipeline_runs', ['document_id'])
    op.create_index('ix_threat_pipeline_runs_threat_id', 'threat_pipeline_runs', ['threat_id'])
    op.add_column('threat_patterns', sa.Column('threat_id', sa.String(36),
                  sa.ForeignKey('threats.id', ondelete='SET NULL'), nullable=True))
    op.create_index('ix_threat_patterns_threat_id', 'threat_patterns', ['threat_id'])


def downgrade() -> None:
    op.drop_index('ix_threat_patterns_threat_id', table_name='threat_patterns')
    op.drop_column('threat_patterns', 'threat_id')
    op.drop_table('threat_pipeline_runs')
    op.drop_table('emulation_runs')
    op.drop_table('emulations')
    op.drop_table('threats')
