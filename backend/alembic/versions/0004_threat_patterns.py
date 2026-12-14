"""Learned detection patterns distilled from trained knowledge

Revision ID: 0004_threat_patterns
Revises: 0003_rag_pipeline
Create Date: 2026-12-14 20:00:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = '0004_threat_patterns'
down_revision: Union[str, None] = '0003_rag_pipeline'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('incidents', sa.Column('analyst_verdict', sa.String(16), nullable=True))
    op.add_column('knowledge_documents',
                  sa.Column('pattern_count', sa.Integer(), nullable=False, server_default='0'))
    op.create_table(
        'threat_patterns',
        sa.Column('id', sa.String(36), primary_key=True),
        sa.Column('document_id', sa.String(36),
                  sa.ForeignKey('knowledge_documents.id', ondelete='CASCADE'), nullable=True),
        sa.Column('kind', sa.String(16), nullable=False),
        sa.Column('name', sa.String(255), nullable=False),
        sa.Column('pattern', sa.Text(), nullable=False),
        sa.Column('match_field', sa.String(32), nullable=False, server_default='any'),
        sa.Column('category', sa.String(64), nullable=False),
        sa.Column('mitre_technique', sa.String(32), nullable=True),
        sa.Column('severity', sa.String(16), nullable=False),
        sa.Column('event_type', sa.String(32), nullable=False),
        sa.Column('threshold_count', sa.Integer(), nullable=True),
        sa.Column('threshold_window_seconds', sa.Integer(), nullable=True),
        sa.Column('rationale', sa.Text(), nullable=False, server_default=''),
        sa.Column('evidence', sa.Text(), nullable=False, server_default=''),
        sa.Column('learned_by', sa.String(32), nullable=False),
        sa.Column('status', sa.String(16), nullable=False, server_default='ACTIVE'),
        sa.Column('prior_confidence', sa.Float(), nullable=False, server_default='0.6'),
        sa.Column('hits', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('true_positives', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('false_positives', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('last_matched_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('enabled_note', sa.Text(), nullable=True),
        sa.Column('is_builtin', sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.create_index('ix_threat_patterns_document_id', 'threat_patterns', ['document_id'])
    op.create_index('ix_threat_patterns_kind', 'threat_patterns', ['kind'])
    op.create_index('ix_threat_patterns_category', 'threat_patterns', ['category'])
    op.create_index('ix_threat_patterns_mitre_technique', 'threat_patterns', ['mitre_technique'])
    op.create_index('ix_threat_patterns_status', 'threat_patterns', ['status'])


def downgrade() -> None:
    op.drop_table('threat_patterns')
    op.drop_column('knowledge_documents', 'pattern_count')
    op.drop_column('incidents', 'analyst_verdict')
