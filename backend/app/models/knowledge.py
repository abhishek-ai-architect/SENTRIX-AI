"""Knowledge base persistence: documents, chunks and the LightRAG-style knowledge graph.

Postgres is the source of truth for everything the RAG pipeline produces.  Embeddings are
stored as raw float32 bytes next to the text they encode, so the in-memory retrieval index
(``app.rag.index``) can always be rebuilt from the database.
"""
import uuid
from datetime import datetime
from typing import Any, Dict, List, Optional

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    LargeBinary,
    String,
    Text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.base import TimestampMixin

# Document lifecycle (training status persisted for every document)
DOC_STATUS_DRAFT = "DRAFT"            # uploaded, text extracted, NOT chunked/embedded
DOC_STATUS_QUEUED = "QUEUED"          # training requested, waiting for a worker
DOC_STATUS_PROCESSING = "PROCESSING"  # pipeline running (see training_stage/progress)
DOC_STATUS_INDEXED = "INDEXED"        # chunks + embeddings + graph created and searchable
DOC_STATUS_FAILED = "FAILED"          # pipeline failed (see training_error)
DOC_STATUSES = (
    DOC_STATUS_DRAFT,
    DOC_STATUS_QUEUED,
    DOC_STATUS_PROCESSING,
    DOC_STATUS_INDEXED,
    DOC_STATUS_FAILED,
)


class KnowledgeDocument(Base, TimestampMixin):
    __tablename__ = "knowledge_documents"

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid.uuid4())
    )
    title: Mapped[str] = mapped_column(String(255), index=True, nullable=False)
    category: Mapped[str] = mapped_column(
        String(64),
        index=True,
        nullable=False
    )  # MITRE_TECHNIQUE, DEFENSIVE_PLAYBOOK, THREAT_INTEL, THREAT_RESEARCH, INCIDENT_POLICY
    version: Mapped[str] = mapped_column(String(32), default="1.0.0", nullable=False)
    source_reference: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    chunk_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    pattern_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    faiss_index_version: Mapped[str] = mapped_column(String(64), default="v1", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    # Ingestion metadata
    source_type: Mapped[str] = mapped_column(
        String(16), default="SEEDED", nullable=False
    )  # SEEDED | TEXT | PDF | DOCX | TXT | MARKDOWN
    original_filename: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    mime_type: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    file_size_bytes: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    page_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    char_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    token_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    content_hash: Mapped[Optional[str]] = mapped_column(String(64), index=True, nullable=True)
    uploaded_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)

    # Training status
    status: Mapped[str] = mapped_column(
        String(16), default=DOC_STATUS_DRAFT, index=True, nullable=False
    )
    is_embedded: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    training_stage: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    training_progress: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    training_error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    training_started_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    trained_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    embedding_model: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    extraction_method: Mapped[Optional[str]] = mapped_column(String(160), nullable=True)
    entity_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    relation_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class KnowledgeChunk(Base):
    """A token-bounded, structure-aware slice of a document plus its embedding."""

    __tablename__ = "knowledge_chunks"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)  # chunk-<md5>
    document_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("knowledge_documents.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    chunk_order: Mapped[int] = mapped_column(Integer, nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    heading: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    token_count: Mapped[int] = mapped_column(Integer, nullable=False)
    embedding: Mapped[Optional[bytes]] = mapped_column(LargeBinary, nullable=True)
    embedding_model: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class KnowledgeEntity(Base):
    """Graph node, merged across chunks and documents (LightRAG entity)."""

    __tablename__ = "knowledge_entities"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)  # ent-<md5(normalized name)>
    name: Mapped[str] = mapped_column(String(255), index=True, nullable=False)
    entity_type: Mapped[str] = mapped_column(String(48), index=True, nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    # [{"d": document_id, "c": chunk_id, "t": description fragment}]
    fragments: Mapped[List[Dict[str, Any]]] = mapped_column(JSONB, default=list, nullable=False)
    document_ids: Mapped[List[str]] = mapped_column(JSONB, default=list, nullable=False)
    source_chunk_ids: Mapped[List[str]] = mapped_column(JSONB, default=list, nullable=False)
    embedding: Mapped[Optional[bytes]] = mapped_column(LargeBinary, nullable=True)
    embedding_model: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class KnowledgeRelation(Base):
    """Undirected graph edge between two entities (LightRAG relationship)."""

    __tablename__ = "knowledge_relations"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)  # rel-<md5(sorted pair)>
    src_entity_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    tgt_entity_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    src_name: Mapped[str] = mapped_column(String(255), nullable=False)
    tgt_name: Mapped[str] = mapped_column(String(255), nullable=False)
    keywords: Mapped[str] = mapped_column(Text, nullable=False, default="")
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    weight: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    # [{"d": document_id, "c": chunk_id, "t": description, "k": keywords, "w": weight}]
    fragments: Mapped[List[Dict[str, Any]]] = mapped_column(JSONB, default=list, nullable=False)
    document_ids: Mapped[List[str]] = mapped_column(JSONB, default=list, nullable=False)
    source_chunk_ids: Mapped[List[str]] = mapped_column(JSONB, default=list, nullable=False)
    embedding: Mapped[Optional[bytes]] = mapped_column(LargeBinary, nullable=True)
    embedding_model: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
