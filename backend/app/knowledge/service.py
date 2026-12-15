import asyncio
import hashlib
import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Set

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.core.exceptions import ConflictException, NotFoundException, ValidationException
from app.knowledge.schemas import (
    KNOWLEDGE_CATEGORIES,
    GraphEntity,
    GraphRelation,
    KnowledgeChunkResponse,
    KnowledgeDocResponse,
    KnowledgeDocSummary,
    KnowledgeGraphResponse,
    KnowledgeQueryResult,
    KnowledgeStatsResponse,
)
from app.models.audit import AuditLog
from app.models.knowledge import (
    DOC_STATUS_DRAFT,
    DOC_STATUS_FAILED,
    DOC_STATUS_INDEXED,
    DOC_STATUS_PROCESSING,
    DOC_STATUS_QUEUED,
    DOC_STATUSES,
    KnowledgeChunk,
    KnowledgeDocument,
    KnowledgeEntity,
    KnowledgeRelation,
)
from app.models.user import User
from app.rag.parsers import ParsedDocument
from app.rag.tokenizer import count_tokens

logger = logging.getLogger("sentrix.knowledge")

# A PROCESSING/QUEUED document untouched for this long is considered abandoned (worker
# crash/restart) and may be re-queued.
STALE_TRAINING_AFTER = timedelta(minutes=20)
_background_tasks: Set[asyncio.Task] = set()


def _preview(text: str, limit: int = 360) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[:limit].rsplit(" ", 1)[0] + "…"


def to_summary(doc: KnowledgeDocument) -> KnowledgeDocSummary:
    summary = KnowledgeDocSummary.model_validate(doc)
    summary.content_preview = _preview(doc.content)
    return summary


def to_detail(doc: KnowledgeDocument) -> KnowledgeDocResponse:
    return KnowledgeDocResponse(**to_summary(doc).model_dump(), content=doc.content)


class KnowledgeService:
    # ------------------------------------------------------------------ reads
    @staticmethod
    async def list_documents(
        db: AsyncSession,
        category: Optional[str] = None,
        status: Optional[str] = None,
    ) -> List[KnowledgeDocument]:
        query = select(KnowledgeDocument).where(KnowledgeDocument.is_active.is_(True))
        if category:
            query = query.where(KnowledgeDocument.category == category)
        if status:
            query = query.where(KnowledgeDocument.status == status.upper())
        query = query.order_by(KnowledgeDocument.created_at.desc(), KnowledgeDocument.title.asc())
        result = await db.execute(query)
        return list(result.scalars().all())

    @staticmethod
    async def get_document(db: AsyncSession, doc_id: str) -> KnowledgeDocument:
        doc = await db.get(KnowledgeDocument, doc_id)
        if not doc or not doc.is_active:
            raise NotFoundException(f"Knowledge document {doc_id} not found")
        return doc

    @staticmethod
    async def list_chunks(db: AsyncSession, doc_id: str) -> List[KnowledgeChunkResponse]:
        await KnowledgeService.get_document(db, doc_id)
        rows = (await db.execute(
            select(KnowledgeChunk.id, KnowledgeChunk.chunk_order, KnowledgeChunk.heading,
                   KnowledgeChunk.token_count, KnowledgeChunk.content,
                   KnowledgeChunk.embedding_model,
                   (KnowledgeChunk.embedding.isnot(None)).label("has_embedding"))
            .where(KnowledgeChunk.document_id == doc_id)
            .order_by(KnowledgeChunk.chunk_order)
        )).all()
        return [KnowledgeChunkResponse(**r._asdict()) for r in rows]

    @staticmethod
    async def document_graph(db: AsyncSession, doc_id: str, limit: int = 150) -> KnowledgeGraphResponse:
        await KnowledgeService.get_document(db, doc_id)
        ent_filter = KnowledgeEntity.document_ids.contains([doc_id])
        rel_filter = KnowledgeRelation.document_ids.contains([doc_id])
        total_e = (await db.execute(select(func.count()).select_from(KnowledgeEntity).where(ent_filter))).scalar_one()
        total_r = (await db.execute(select(func.count()).select_from(KnowledgeRelation).where(rel_filter))).scalar_one()
        entities = (await db.execute(
            select(KnowledgeEntity).where(ent_filter)
            .order_by(func.jsonb_array_length(KnowledgeEntity.source_chunk_ids).desc(), KnowledgeEntity.name)
            .limit(limit)
        )).scalars().all()
        relations = (await db.execute(
            select(KnowledgeRelation).where(rel_filter)
            .order_by(KnowledgeRelation.weight.desc()).limit(limit)
        )).scalars().all()
        return KnowledgeGraphResponse(
            document_id=doc_id,
            entities=[GraphEntity(id=e.id, name=e.name, entity_type=e.entity_type,
                                  description=e.description, document_count=len(e.document_ids or []),
                                  chunk_count=len(e.source_chunk_ids or [])) for e in entities],
            relations=[GraphRelation(id=r.id, src_name=r.src_name, tgt_name=r.tgt_name,
                                     keywords=r.keywords, description=r.description,
                                     weight=r.weight) for r in relations],
            total_entities=total_e,
            total_relations=total_r,
        )

    @staticmethod
    async def stats(db: AsyncSession) -> KnowledgeStatsResponse:
        from app.rag.embeddings import EmbeddingModel
        from app.rag.index import get_index

        by_status = dict((await db.execute(
            select(KnowledgeDocument.status, func.count())
            .where(KnowledgeDocument.is_active.is_(True))
            .group_by(KnowledgeDocument.status)
        )).all())
        counts = {s: int(by_status.get(s, 0)) for s in DOC_STATUSES}
        chunks = (await db.execute(select(func.count()).select_from(KnowledgeChunk))).scalar_one()
        entities = (await db.execute(select(func.count()).select_from(KnowledgeEntity))).scalar_one()
        relations = (await db.execute(select(func.count()).select_from(KnowledgeRelation))).scalar_one()
        from app.models.threat_pattern import ThreatPattern

        patterns = (await db.execute(select(func.count()).select_from(ThreatPattern))).scalar_one()
        model = EmbeddingModel.get()
        return KnowledgeStatsResponse(
            documents_total=sum(counts.values()),
            documents_by_status=counts,
            chunks=chunks,
            entities=entities,
            relations=relations,
            patterns=patterns,
            embedding_model=model.model_name,
            embedding_dimension=model.dim,
            embedding_backend="fastembed-onnx" if model.is_neural else "hash-fallback",
            index=get_index().stats(),
            chunk_token_size=settings.RAG_CHUNK_TOKEN_SIZE,
            chunk_overlap_tokens=settings.RAG_CHUNK_OVERLAP_TOKENS,
            max_upload_mb=settings.RAG_MAX_UPLOAD_MB,
        )

    # ------------------------------------------------------------------ writes
    @staticmethod
    async def create_document(
        db: AsyncSession,
        user: User,
        parsed: ParsedDocument,
        title: str,
        category: str,
        source_reference: Optional[str],
        original_filename: Optional[str],
        file_size_bytes: Optional[int],
    ) -> KnowledgeDocument:
        title = " ".join((title or "").split())
        if len(title) < 3:
            raise ValidationException("Title must be at least 3 characters")
        if category not in KNOWLEDGE_CATEGORIES:
            raise ValidationException(f"Unknown category '{category}'")
        content_hash = hashlib.sha256(parsed.text.encode("utf-8")).hexdigest()
        duplicate = (await db.execute(
            select(KnowledgeDocument.id, KnowledgeDocument.title)
            .where(KnowledgeDocument.content_hash == content_hash,
                   KnowledgeDocument.is_active.is_(True))
        )).first()
        if duplicate:
            raise ConflictException(
                f"This content is already in the knowledge base as '{duplicate.title}' ({duplicate.id})"
            )
        doc = KnowledgeDocument(
            title=title[:255],
            category=category,
            version="1.0.0",
            source_reference=(source_reference or "").strip()[:255] or None,
            content=parsed.text,
            chunk_count=0,
            faiss_index_version="none",
            is_active=True,
            source_type=parsed.source_type,
            original_filename=(original_filename or None) and original_filename[:255],
            mime_type=parsed.mime_type,
            file_size_bytes=file_size_bytes,
            page_count=parsed.page_count,
            char_count=len(parsed.text),
            token_count=count_tokens(parsed.text),
            content_hash=content_hash,
            uploaded_by=user.username,
            status=DOC_STATUS_DRAFT,
            is_embedded=False,
            training_progress=0,
        )
        db.add(doc)
        await db.flush()
        db.add(AuditLog(
            user_id=user.id, action="KNOWLEDGE_DOCUMENT_UPLOADED", resource_type="knowledge_document",
            resource_id=doc.id,
            details={"title": doc.title, "source_type": doc.source_type, "chars": doc.char_count,
                     "tokens": doc.token_count, "filename": doc.original_filename},
        ))
        await db.commit()
        await db.refresh(doc)
        return doc

    @staticmethod
    def _is_stale(doc: KnowledgeDocument) -> bool:
        updated = doc.updated_at
        if updated.tzinfo is None:
            updated = updated.replace(tzinfo=timezone.utc)
        return datetime.now(timezone.utc) - updated > STALE_TRAINING_AFTER

    @staticmethod
    async def request_training(db: AsyncSession, user: User, doc_id: str) -> str:
        doc = await KnowledgeService.get_document(db, doc_id)
        if doc.status in (DOC_STATUS_QUEUED, DOC_STATUS_PROCESSING) and not KnowledgeService._is_stale(doc):
            raise ConflictException("This document is already being trained")
        previous_status = doc.status
        doc.status = DOC_STATUS_QUEUED
        doc.training_stage = "QUEUED"
        doc.training_progress = 0
        doc.training_error = None
        db.add(AuditLog(
            user_id=user.id, action="KNOWLEDGE_TRAINING_REQUESTED", resource_type="knowledge_document",
            resource_id=doc.id, details={"title": doc.title, "previous_status": previous_status},
        ))
        await db.commit()
        return KnowledgeService.dispatch_training(doc.id)

    @staticmethod
    def dispatch_training(doc_id: str) -> str:
        """Queue on Celery; if the broker is unreachable, train inside the API process."""
        try:
            from app.workers.tasks import train_knowledge_document_task

            train_knowledge_document_task.apply_async(args=[doc_id], retry=False)
            return "celery"
        except Exception as exc:
            logger.warning("Celery unavailable (%s); training %s in-process", exc.__class__.__name__, doc_id)
            from app.rag.pipeline import train_document

            task = asyncio.create_task(train_document(doc_id, AsyncSessionLocal))
            _background_tasks.add(task)
            task.add_done_callback(_background_tasks.discard)
            return "in_process"

    @staticmethod
    async def stop_training(db: AsyncSession, user: User, doc_id: str) -> Dict[str, Any]:
        """Stop a training (document pipeline or its emulation build) and roll back all its work."""
        from app.rag.pipeline import PipelineError, stop_training

        doc = await KnowledgeService.get_document(db, doc_id)
        title = doc.title
        await db.commit()  # release the read before the rollback takes the graph lock
        try:
            removed = await stop_training(doc_id, AsyncSessionLocal, by=user.username)
        except PipelineError as exc:
            raise ConflictException(str(exc))
        db.add(AuditLog(
            user_id=user.id, action="KNOWLEDGE_TRAINING_STOPPED", resource_type="knowledge_document",
            resource_id=doc_id, details={"title": title, **{k: v for k, v in removed.items() if k != "runs"}},
        ))
        await db.commit()
        await _refresh_live_detection()
        return removed

    @staticmethod
    async def delete_document(db: AsyncSession, user: User, doc_id: str) -> None:
        from app.rag.pipeline import delete_document

        doc = await KnowledgeService.get_document(db, doc_id)
        if doc.status == DOC_STATUS_PROCESSING and not KnowledgeService._is_stale(doc):
            raise ConflictException("Wait for training to finish before deleting this document")
        title = doc.title
        db.add(AuditLog(
            user_id=user.id, action="KNOWLEDGE_DOCUMENT_DELETED", resource_type="knowledge_document",
            resource_id=doc_id, details={"title": title, "status": doc.status},
        ))
        await db.commit()
        await delete_document(doc_id, AsyncSessionLocal)

    @staticmethod
    async def delete_all(db: AsyncSession, user: User) -> Dict[str, int]:
        """Wipe every knowledge document with its chunks, embeddings, graph and learned patterns."""
        from app.rag.pipeline import delete_all_documents

        titles = (await db.execute(select(KnowledgeDocument.id, KnowledgeDocument.title))).all()
        # One audit row per document doubles as a tombstone: seeding skips deleted defaults.
        for doc_id, title in titles:
            db.add(AuditLog(
                user_id=user.id, action="KNOWLEDGE_DOCUMENT_DELETED", resource_type="knowledge_document",
                resource_id=doc_id, details={"title": title, "bulk": True},
            ))
        db.add(AuditLog(
            user_id=user.id, action="KNOWLEDGE_BASE_WIPED", resource_type="knowledge_document",
            resource_id="*", details={"documents": len(titles)},
        ))
        await db.commit()
        return await delete_all_documents(AsyncSessionLocal)

    # ------------------------------------------------------------------ retrieval
    @staticmethod
    def query_vector_store(query_text: str, top_k: int = 4, mode: str = "mix") -> List[KnowledgeQueryResult]:
        from app.rag.retriever import retrieve

        result = retrieve(query_text, mode=mode, top_k=top_k)
        return [
            KnowledgeQueryResult(
                document_id=c["document_id"], title=c["title"], category=c["category"],
                text=c["text"], source=c.get("source"), relevance_score=c["relevance_score"],
            )
            for c in result.chunks
        ]


async def _refresh_live_detection() -> None:
    """Learned detections and emulations may have been removed: reload the live matcher and the
    traffic simulator now rather than at their next periodic refresh."""
    try:
        from app.learning.matcher import matcher

        await matcher.refresh_if_stale(force=True)
    except Exception as exc:  # pragma: no cover
        logger.debug("Matcher refresh skipped: %s", exc)
    try:
        from app.weblogs.hub import hub

        await hub.refresh(force=True)
    except Exception as exc:  # pragma: no cover
        logger.debug("Traffic simulator refresh skipped: %s", exc)


__all__ = ["KnowledgeService", "to_summary", "to_detail", "DOC_STATUS_FAILED", "DOC_STATUS_INDEXED"]
