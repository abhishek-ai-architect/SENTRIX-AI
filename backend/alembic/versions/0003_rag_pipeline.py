"""LightRAG-style ingestion pipeline: document status, chunks and knowledge graph

Revision ID: 0003_rag_pipeline
Revises: 0002_llm_provider_configs
Create Date: 2026-12-14 16:00:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = '0003_rag_pipeline'
down_revision: Union[str, None] = '0002_llm_provider_configs'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_DOC_COLUMNS = [
    sa.Column('source_type', sa.String(16), nullable=False, server_default='SEEDED'),
    sa.Column('original_filename', sa.String(255), nullable=True),
    sa.Column('mime_type', sa.String(128), nullable=True),
    sa.Column('file_size_bytes', sa.Integer(), nullable=True),
    sa.Column('page_count', sa.Integer(), nullable=True),
    sa.Column('char_count', sa.Integer(), nullable=False, server_default='0'),
    sa.Column('token_count', sa.Integer(), nullable=False, server_default='0'),
    sa.Column('content_hash', sa.String(64), nullable=True),
    sa.Column('uploaded_by', sa.String(64), nullable=True),
    # Existing (seeded) rows were only in the legacy hash-embedding store: they start as
    # DRAFT and are re-trained through the new pipeline by scripts/seed_knowledge.py.
    sa.Column('status', sa.String(16), nullable=False, server_default='DRAFT'),
    sa.Column('is_embedded', sa.Boolean(), nullable=False, server_default=sa.false()),
    sa.Column('training_stage', sa.String(32), nullable=True),
    sa.Column('training_progress', sa.Integer(), nullable=False, server_default='0'),
    sa.Column('training_error', sa.Text(), nullable=True),
    sa.Column('training_started_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('trained_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('embedding_model', sa.String(128), nullable=True),
    sa.Column('extraction_method', sa.String(160), nullable=True),
    sa.Column('entity_count', sa.Integer(), nullable=False, server_default='0'),
    sa.Column('relation_count', sa.Integer(), nullable=False, server_default='0'),
]


def upgrade() -> None:
    for column in _DOC_COLUMNS:
        op.add_column('knowledge_documents', column)
    op.create_index('ix_knowledge_documents_status', 'knowledge_documents', ['status'])
    op.create_index('ix_knowledge_documents_content_hash', 'knowledge_documents', ['content_hash'])

    op.create_table(
        'knowledge_chunks',
        sa.Column('id', sa.String(64), primary_key=True),
        sa.Column('document_id', sa.String(36),
                  sa.ForeignKey('knowledge_documents.id', ondelete='CASCADE'), nullable=False),
        sa.Column('chunk_order', sa.Integer(), nullable=False),
        sa.Column('content', sa.Text(), nullable=False),
        sa.Column('heading', sa.String(255), nullable=True),
        sa.Column('token_count', sa.Integer(), nullable=False),
        sa.Column('embedding', sa.LargeBinary(), nullable=True),
        sa.Column('embedding_model', sa.String(128), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_knowledge_chunks_document_id', 'knowledge_chunks', ['document_id'])

    op.create_table(
        'knowledge_entities',
        sa.Column('id', sa.String(64), primary_key=True),
        sa.Column('name', sa.String(255), nullable=False),
        sa.Column('entity_type', sa.String(48), nullable=False),
        sa.Column('description', sa.Text(), nullable=False, server_default=''),
        sa.Column('fragments', postgresql.JSONB(), nullable=False, server_default='[]'),
        sa.Column('document_ids', postgresql.JSONB(), nullable=False, server_default='[]'),
        sa.Column('source_chunk_ids', postgresql.JSONB(), nullable=False, server_default='[]'),
        sa.Column('embedding', sa.LargeBinary(), nullable=True),
        sa.Column('embedding_model', sa.String(128), nullable=True),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_knowledge_entities_name', 'knowledge_entities', ['name'])
    op.create_index('ix_knowledge_entities_entity_type', 'knowledge_entities', ['entity_type'])
    op.create_index('ix_knowledge_entities_document_ids', 'knowledge_entities', ['document_ids'],
                    postgresql_using='gin')

    op.create_table(
        'knowledge_relations',
        sa.Column('id', sa.String(64), primary_key=True),
        sa.Column('src_entity_id', sa.String(64), nullable=False),
        sa.Column('tgt_entity_id', sa.String(64), nullable=False),
        sa.Column('src_name', sa.String(255), nullable=False),
        sa.Column('tgt_name', sa.String(255), nullable=False),
        sa.Column('keywords', sa.Text(), nullable=False, server_default=''),
        sa.Column('description', sa.Text(), nullable=False, server_default=''),
        sa.Column('weight', sa.Float(), nullable=False, server_default='1.0'),
        sa.Column('fragments', postgresql.JSONB(), nullable=False, server_default='[]'),
        sa.Column('document_ids', postgresql.JSONB(), nullable=False, server_default='[]'),
        sa.Column('source_chunk_ids', postgresql.JSONB(), nullable=False, server_default='[]'),
        sa.Column('embedding', sa.LargeBinary(), nullable=True),
        sa.Column('embedding_model', sa.String(128), nullable=True),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_knowledge_relations_src_entity_id', 'knowledge_relations', ['src_entity_id'])
    op.create_index('ix_knowledge_relations_tgt_entity_id', 'knowledge_relations', ['tgt_entity_id'])
    op.create_index('ix_knowledge_relations_document_ids', 'knowledge_relations', ['document_ids'],
                    postgresql_using='gin')


def downgrade() -> None:
    op.drop_table('knowledge_relations')
    op.drop_table('knowledge_entities')
    op.drop_table('knowledge_chunks')
    op.drop_index('ix_knowledge_documents_content_hash', table_name='knowledge_documents')
    op.drop_index('ix_knowledge_documents_status', table_name='knowledge_documents')
    for column in reversed(_DOC_COLUMNS):
        op.drop_column('knowledge_documents', column.name)
