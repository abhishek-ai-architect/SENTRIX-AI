"""Training pipeline: DRAFT/QUEUED document -> chunks + embeddings + knowledge graph -> INDEXED.

Stages (persisted on ``knowledge_documents.training_stage`` / ``training_progress`` so the UI
can poll live progress):

  CHUNKING (5%) -> EMBEDDING (15-40%) -> EXTRACTING (40-80%) -> GRAPH (80-92%)
  -> INDEXING (92-99%) -> INDEXED (100%)        | any error -> FAILED (+ training_error)

Graph writes run in one transaction guarded by a Postgres advisory lock, so two documents
trained concurrently never race on a shared entity (e.g. both mention "LockBit").
Re-training replaces the document's previous contribution; deleting removes it.
"""
from __future__ import annotations

import asyncio
import hashlib
import logging
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple

from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import settings
from app.models.knowledge import (
    DOC_STATUS_FAILED,
    DOC_STATUS_INDEXED,
    DOC_STATUS_PROCESSING,
    KnowledgeChunk,
    KnowledgeDocument,
    KnowledgeEntity,
    KnowledgeRelation,
)
from app.rag.chunker import Chunk, chunk_text, embedding_text
from app.rag.embeddings import EmbeddingModel, to_bytes
from app.rag.extraction import (
    HEURISTIC_EXTRACTOR,
    ChunkExtraction,
    canonical_name,
    extract_chunks,
    normalize_entity_key,
)
from app.rag.index import rebuild_from_db

logger = logging.getLogger("sentrix.rag.pipeline")

_GRAPH_LOCK_KEY = 0x5E7E1A61  # pg_advisory_xact_lock key for graph merges
_MAX_FRAGMENTS = 60
_MAX_DESCRIPTION_CHARS = 1200


class PipelineError(RuntimeError):
    pass


def _now() -> datetime:
    return datetime.now(timezone.utc)


def entity_id(name: str) -> str:
    return "ent-" + hashlib.md5(normalize_entity_key(name).encode("utf-8")).hexdigest()


def relation_id(src_key: str, tgt_key: str) -> str:
    a, b = sorted((src_key, tgt_key))
    return "rel-" + hashlib.md5(f"{a}<|>{b}".encode("utf-8")).hexdigest()


def _summarize(fragments: List[Dict[str, Any]], limit: int = _MAX_DESCRIPTION_CHARS) -> str:
    """Merge description fragments: unique sentences in first-seen order, length capped."""
    seen, parts, size = set(), [], 0
    for fragment in fragments:
        t = (fragment.get("t") or "").strip()
        key = t.lower()
        if not t or key in seen:
            continue
        if size + len(t) > limit and parts:
            break
        seen.add(key)
        parts.append(t)
        size += len(t) + 1
    return " ".join(parts)


def _entity_text(name: str, etype: str, description: str) -> str:
    return f"{name} ({etype})\n{description}"


def _relation_text(src: str, tgt: str, keywords: str, description: str) -> str:
    return f"{keywords}\t{src}\n{tgt}\n{description}"


# ---------------------------------------------------------------- progress
class ProgressReporter:
    """Writes stage/progress in short independent transactions (visible to pollers)."""

    def __init__(self, session_factory: async_sessionmaker, document_id: str):
        self.session_factory = session_factory
        self.document_id = document_id
        self._last = (-1, "")

    async def __call__(self, stage: str, progress: int, **fields: Any) -> None:
        progress = max(0, min(100, int(progress)))
        if (progress, stage) == self._last and not fields:
            return
        self._last = (progress, stage)
        async with self.session_factory() as session:
            doc = await session.get(KnowledgeDocument, self.document_id)
            if doc is None:
                raise PipelineError("Document was deleted during training")
            doc.training_stage = stage
            doc.training_progress = progress
            for key, value in fields.items():
                setattr(doc, key, value)
            await session.commit()


# ---------------------------------------------------------------- graph maintenance
async def _acquire_graph_lock(session: AsyncSession) -> None:
    if session.bind is not None and session.bind.dialect.name == "postgresql":
        await session.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": _GRAPH_LOCK_KEY})


def _recompute_entity(entity: KnowledgeEntity) -> None:
    fragments = entity.fragments or []
    types = Counter(f.get("y") for f in fragments if f.get("y"))
    # Prefer a specific type over the generic CONCEPT whenever any extractor gave one.
    specific = [t for t, _ in types.most_common() if t != "CONCEPT"]
    entity.entity_type = specific[0] if specific else (types.most_common(1)[0][0] if types else "CONCEPT")
    entity.description = _summarize(fragments) or entity.name
    entity.document_ids = sorted({f["d"] for f in fragments})
    entity.source_chunk_ids = list(dict.fromkeys(f["c"] for f in fragments))
    entity.updated_at = _now()


def _recompute_relation(relation: KnowledgeRelation) -> None:
    fragments = relation.fragments or []
    keyword_counter: Counter = Counter()
    for f in fragments:
        for kw in (f.get("k") or "").split(","):
            kw = kw.strip().lower()
            if kw:
                keyword_counter[kw] += 1
    relation.keywords = ", ".join(k for k, _ in keyword_counter.most_common(5)) or "related to"
    relation.description = _summarize(fragments, 800)
    relation.weight = round(sum(float(f.get("w", 1.0)) for f in fragments), 3)
    relation.document_ids = sorted({f["d"] for f in fragments})
    relation.source_chunk_ids = list(dict.fromkeys(f["c"] for f in fragments))
    relation.updated_at = _now()


async def _embed_graph_items(entities: Iterable[KnowledgeEntity],
                             relations: Iterable[KnowledgeRelation]) -> None:
    model = EmbeddingModel.get()
    entities, relations = list(entities), list(relations)
    if entities:
        vecs = await asyncio.to_thread(model.embed_documents, [
            _entity_text(e.name, e.entity_type, e.description) for e in entities])
        for e, v in zip(entities, vecs):
            e.embedding, e.embedding_model = to_bytes(v), model.model_name
    if relations:
        vecs = await asyncio.to_thread(model.embed_documents, [
            _relation_text(r.src_name, r.tgt_name, r.keywords, r.description) for r in relations])
        for r, v in zip(relations, vecs):
            r.embedding, r.embedding_model = to_bytes(v), model.model_name


async def remove_document_contribution(session: AsyncSession, document_id: str) -> Tuple[int, int]:
    """Strip a document's fragments from the graph (delete orphaned nodes/edges).

    Caller must hold the graph lock.  Returns (entities_deleted, relations_deleted).
    """
    deleted_e = deleted_r = 0
    touched_e: List[KnowledgeEntity] = []
    touched_r: List[KnowledgeRelation] = []
    relations = (await session.execute(
        select(KnowledgeRelation).where(KnowledgeRelation.document_ids.contains([document_id]))
    )).scalars().all()
    for rel in relations:
        rel.fragments = [f for f in (rel.fragments or []) if f.get("d") != document_id]
        if not rel.fragments:
            await session.delete(rel)
            deleted_r += 1
        else:
            _recompute_relation(rel)
            touched_r.append(rel)
    entities = (await session.execute(
        select(KnowledgeEntity).where(KnowledgeEntity.document_ids.contains([document_id]))
    )).scalars().all()
    for ent in entities:
        ent.fragments = [f for f in (ent.fragments or []) if f.get("d") != document_id]
        if not ent.fragments:
            await session.delete(ent)
            deleted_e += 1
        else:
            _recompute_entity(ent)
            touched_e.append(ent)
    await session.flush()
    if deleted_e:
        # Edges whose endpoint vanished (possible when another doc only had the edge).
        alive = {e.id for e in touched_e}
        gone = {e.id for e in entities} - alive
        if gone:
            res = await session.execute(delete(KnowledgeRelation).where(
                (KnowledgeRelation.src_entity_id.in_(gone)) | (KnowledgeRelation.tgt_entity_id.in_(gone))))
            deleted_r += res.rowcount or 0
            touched_r = [r for r in touched_r if r.src_entity_id not in gone and r.tgt_entity_id not in gone]
    await _embed_graph_items(touched_e, touched_r)
    await session.execute(delete(KnowledgeChunk).where(KnowledgeChunk.document_id == document_id))
    return deleted_e, deleted_r


async def _merge_document_graph(
    session: AsyncSession,
    document_id: str,
    chunk_ids: List[str],
    extractions: List[ChunkExtraction],
) -> Tuple[int, int]:
    """Upsert this document's entities/relations (LightRAG merge_nodes_and_edges)."""
    ent_frags: Dict[str, Dict[str, Any]] = {}
    rel_frags: Dict[str, Dict[str, Any]] = {}
    for chunk_id, extraction in zip(chunk_ids, extractions):
        for e in extraction.entities:
            key = normalize_entity_key(e.name)
            if not key:
                continue
            slot = ent_frags.setdefault(key, {"name": canonical_name(e.name), "frags": []})
            slot["frags"].append({"d": document_id, "c": chunk_id, "t": e.description, "y": e.entity_type})
        for r in extraction.relations:
            sk, tk = normalize_entity_key(r.source), normalize_entity_key(r.target)
            if not sk or not tk or sk == tk or sk not in ent_frags or tk not in ent_frags:
                continue
            rid = relation_id(sk, tk)
            src_key, tgt_key = sorted((sk, tk))
            slot = rel_frags.setdefault(rid, {"src": src_key, "tgt": tgt_key, "frags": []})
            slot["frags"].append({"d": document_id, "c": chunk_id, "t": r.description,
                                  "k": r.keywords, "w": r.weight})

    ids = {entity_id(k): k for k in ent_frags}
    existing = {e.id: e for e in (await session.execute(
        select(KnowledgeEntity).where(KnowledgeEntity.id.in_(list(ids)))
    )).scalars()} if ids else {}
    touched_entities: List[KnowledgeEntity] = []
    names: Dict[str, str] = {}
    for eid, key in ids.items():
        slot = ent_frags[key]
        entity = existing.get(eid)
        if entity is None:
            entity = KnowledgeEntity(id=eid, name=slot["name"][:255], entity_type="CONCEPT",
                                     description="", fragments=[], document_ids=[],
                                     source_chunk_ids=[], updated_at=_now())
            session.add(entity)
        entity.fragments = ((entity.fragments or []) + slot["frags"])[-_MAX_FRAGMENTS:]
        _recompute_entity(entity)
        touched_entities.append(entity)
        names[key] = entity.name

    existing_r = {r.id: r for r in (await session.execute(
        select(KnowledgeRelation).where(KnowledgeRelation.id.in_(list(rel_frags)))
    )).scalars()} if rel_frags else {}
    touched_relations: List[KnowledgeRelation] = []
    for rid, slot in rel_frags.items():
        relation = existing_r.get(rid)
        if relation is None:
            relation = KnowledgeRelation(
                id=rid, src_entity_id=entity_id(slot["src"]), tgt_entity_id=entity_id(slot["tgt"]),
                src_name=names[slot["src"]][:255], tgt_name=names[slot["tgt"]][:255],
                keywords="", description="", weight=0.0, fragments=[], document_ids=[],
                source_chunk_ids=[], updated_at=_now(),
            )
            session.add(relation)
        relation.fragments = ((relation.fragments or []) + slot["frags"])[-_MAX_FRAGMENTS:]
        _recompute_relation(relation)
        touched_relations.append(relation)

    await _embed_graph_items(touched_entities, touched_relations)
    return len(touched_entities), len(touched_relations)


# ---------------------------------------------------------------- main entry point
async def train_document(
    document_id: str,
    session_factory: async_sessionmaker,
    force_heuristic: bool = False,
) -> Dict[str, Any]:
    started = time.perf_counter()
    report = ProgressReporter(session_factory, document_id)
    try:
        async with session_factory() as session:
            doc = await session.get(KnowledgeDocument, document_id)
            if doc is None:
                raise PipelineError("Document not found")
            title, content = doc.title, doc.content
            doc.status = DOC_STATUS_PROCESSING
            doc.training_stage = "CHUNKING"
            doc.training_progress = 5
            doc.training_error = None
            doc.training_started_at = _now()
            await session.commit()

        # 1. Chunking -------------------------------------------------------------
        chunks: List[Chunk] = await asyncio.to_thread(
            chunk_text, content, settings.RAG_CHUNK_TOKEN_SIZE, settings.RAG_CHUNK_OVERLAP_TOKENS)
        if not chunks:
            raise PipelineError("Document produced no indexable chunks")
        total_tokens = sum(c.tokens for c in chunks)
        if total_tokens > settings.RAG_MAX_DOCUMENT_TOKENS:
            raise PipelineError(
                f"Document too large ({total_tokens} tokens > {settings.RAG_MAX_DOCUMENT_TOKENS} limit)")
        chunk_ids = [c.chunk_id(document_id) for c in chunks]
        await report("EMBEDDING", 15)

        # 2. Chunk embeddings (batched, progress per batch) ---------------------------
        model = EmbeddingModel.get()
        texts = [embedding_text(title, c) for c in chunks]
        vectors = []
        batch = max(8, settings.EMBEDDING_BATCH_SIZE)
        for i in range(0, len(texts), batch):
            vectors.extend(await asyncio.to_thread(model.embed_documents, texts[i:i + batch]))
            await report("EMBEDDING", 15 + int(25 * min(1.0, (i + batch) / len(texts))))

        # 3. Entity & relation extraction -------------------------------------------
        runtime = None
        if not force_heuristic and settings.RAG_LLM_EXTRACTION \
                and len(chunks) <= settings.RAG_EXTRACTION_MAX_CHUNKS_LLM:
            from app.llm.runtime import resolve_runtime_config

            resolved = await resolve_runtime_config()
            runtime = None if resolved.is_offline else resolved
        await report("EXTRACTING", 40)

        async def on_extract(done: int, total: int) -> None:
            await report("EXTRACTING", 40 + int(40 * done / total))

        extractions, method = await extract_chunks(
            [c.content for c in chunks], title, runtime=runtime,
            concurrency=settings.RAG_EXTRACTION_CONCURRENCY, progress_cb=on_extract)

        # 3b. Threat-pattern learning: turn the document into validated detection logic -----
        await report("LEARNING", 81)
        learn_runtime = runtime
        if learn_runtime is None and not force_heuristic and settings.RAG_LLM_EXTRACTION:
            from app.llm.runtime import resolve_runtime_config

            resolved = await resolve_runtime_config()
            learn_runtime = None if resolved.is_offline else resolved
        from app.learning.store import draft_patterns, replace_document_patterns

        pattern_drafts, learning_report = await draft_patterns(title, content, learn_runtime)
        await report("GRAPH", 84)

        # 4. Persist chunks + merge graph (single transaction, advisory lock) ---------
        async with session_factory() as session:
            await _acquire_graph_lock(session)
            await remove_document_contribution(session, document_id)
            now = _now()
            for chunk, cid, vec in zip(chunks, chunk_ids, vectors):
                session.add(KnowledgeChunk(
                    id=cid, document_id=document_id, chunk_order=chunk.order, content=chunk.content,
                    heading=(chunk.heading or None) and chunk.heading[:255], token_count=chunk.tokens,
                    embedding=to_bytes(vec), embedding_model=model.model_name, created_at=now,
                ))
            await session.flush()
            n_entities, n_relations = await _merge_document_graph(
                session, document_id, chunk_ids, extractions)
            n_patterns = await replace_document_patterns(session, document_id, pattern_drafts)
            doc = await session.get(KnowledgeDocument, document_id)
            if doc is None:
                raise PipelineError("Document was deleted during training")
            doc.chunk_count = len(chunks)
            doc.token_count = total_tokens
            doc.entity_count = n_entities
            doc.relation_count = n_relations
            doc.pattern_count = n_patterns
            doc.embedding_model = model.model_name
            doc.extraction_method = method
            doc.training_stage = "INDEXING"
            doc.training_progress = 92
            await session.commit()

        # 5. Publish the retrieval index (includes this doc before it flips to INDEXED)
        async with session_factory() as session:
            index = await rebuild_from_db(session, include_document_ids=[document_id])
            doc = await session.get(KnowledgeDocument, document_id)
            doc.status = DOC_STATUS_INDEXED
            doc.is_embedded = True
            doc.training_stage = "INDEXED"
            doc.training_progress = 100
            doc.trained_at = _now()
            doc.faiss_index_version = index.version[:64]
            await session.commit()

        elapsed = round(time.perf_counter() - started, 2)
        logger.info("Trained document %s: %d chunks, %d entities, %d relations, %d patterns via %s in %.2fs",
                    document_id, len(chunks), n_entities, n_relations, n_patterns, method, elapsed)
        return {"document_id": document_id, "status": DOC_STATUS_INDEXED, "chunks": len(chunks),
                "entities": n_entities, "relations": n_relations, "patterns": n_patterns,
                "learning": learning_report, "extraction_method": method,
                "embedding_model": model.model_name, "seconds": elapsed}
    except Exception as exc:
        message = str(exc) if isinstance(exc, PipelineError) else f"{exc.__class__.__name__}: {exc}"
        logger.exception("Training failed for document %s", document_id)
        try:
            async with session_factory() as session:
                doc = await session.get(KnowledgeDocument, document_id)
                if doc is not None:
                    doc.status = DOC_STATUS_FAILED
                    doc.training_stage = "FAILED"
                    doc.training_error = message[:2000]
                    doc.is_embedded = False
                    await session.commit()
        except Exception:  # pragma: no cover - DB unavailable
            logger.exception("Could not record training failure for %s", document_id)
        return {"document_id": document_id, "status": DOC_STATUS_FAILED, "error": message}


async def delete_all_documents(session_factory: async_sessionmaker) -> Dict[str, int]:
    """Wipe the knowledge base: documents, chunks + embeddings, graph and learned patterns.

    Learned patterns and chunks go through ON DELETE CASCADE; entities and relations are not
    linked by foreign key, so they are deleted explicitly. The empty index is then published.
    """
    from sqlalchemy import func

    from app.models.threat_pattern import ThreatPattern

    async with session_factory() as session:
        await _acquire_graph_lock(session)
        counts = {}
        for key, model in (("documents", KnowledgeDocument), ("chunks", KnowledgeChunk),
                           ("entities", KnowledgeEntity), ("relations", KnowledgeRelation),
                           ("patterns", ThreatPattern)):
            counts[key] = (await session.execute(select(func.count()).select_from(model))).scalar_one()
        await session.execute(delete(KnowledgeRelation))
        await session.execute(delete(KnowledgeEntity))
        await session.execute(delete(ThreatPattern).where(ThreatPattern.document_id.is_not(None)))
        await session.execute(delete(KnowledgeChunk))
        await session.execute(delete(KnowledgeDocument))
        await session.commit()
    async with session_factory() as session:
        await rebuild_from_db(session)
    return counts


async def delete_document(document_id: str, session_factory: async_sessionmaker) -> None:
    async with session_factory() as session:
        await _acquire_graph_lock(session)
        await remove_document_contribution(session, document_id)
        await session.execute(delete(KnowledgeDocument).where(KnowledgeDocument.id == document_id))
        await session.commit()
    async with session_factory() as session:
        await rebuild_from_db(session)
