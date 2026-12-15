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
    DOC_STATUS_DRAFT,
    DOC_STATUS_FAILED,
    DOC_STATUS_INDEXED,
    DOC_STATUS_PROCESSING,
    DOC_STATUS_QUEUED,
    KnowledgeChunk,
    KnowledgeDocument,
    KnowledgeEntity,
    KnowledgeRelation,
)
from app.models.threat import ThreatPipelineRun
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

STAGE_CANCELLED = "CANCELLED"   # training_stage of a document whose training was stopped and rolled back
RUN_CANCELLED = "CANCELLED"     # threat_pipeline_runs.status of a stopped training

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
class TrainingCancelled(Exception):
    """An administrator stopped the training; the API has already rolled its work back."""


class ProgressReporter:
    """Writes stage/progress in short independent transactions (visible to pollers)."""

    def __init__(self, session_factory: async_sessionmaker, document_id: str):
        self.session_factory = session_factory
        self.document_id = document_id
        self._last = (-1, "")
        #: training_started_at of this training: a stop (or a newer training) changes it.
        self.token: Optional[datetime] = None

    def owns(self, doc: Optional[KnowledgeDocument]) -> bool:
        return doc is not None and doc.status == DOC_STATUS_PROCESSING and doc.training_started_at == self.token

    async def check(self, session: Optional[AsyncSession] = None) -> None:
        """Raise TrainingCancelled if an administrator stopped this training."""
        if session is not None:
            doc = await session.get(KnowledgeDocument, self.document_id, populate_existing=True)
            if not self.owns(doc):
                raise TrainingCancelled()
            return
        async with self.session_factory() as fresh:
            await self.check(fresh)

    async def __call__(self, stage: str, progress: int, **fields: Any) -> None:
        progress = max(0, min(100, int(progress)))
        if (progress, stage) == self._last and not fields:
            return
        self._last = (progress, stage)
        async with self.session_factory() as session:
            doc = await session.get(KnowledgeDocument, self.document_id)
            if doc is None:
                raise PipelineError("Document was deleted during training")
            if self.token is not None and not self.owns(doc):
                raise TrainingCancelled()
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
            if doc.training_stage == STAGE_CANCELLED:
                logger.info("Training of %s was stopped before it started", document_id)
                return {"document_id": document_id, "status": "CANCELLED"}
            title, content = doc.title, doc.content
            doc.status = DOC_STATUS_PROCESSING
            doc.training_stage = "CHUNKING"
            doc.training_progress = 5
            doc.training_error = None
            doc.training_started_at = _now()
            doc_facts = {"phase": "open", "document": title[:200], "source_type": doc.source_type,
                         "pages": doc.page_count, "chars": len(content or "")}
            await session.commit()
            report.token = doc.training_started_at

        # The pipeline run starts with the document itself, so the Agent Floor can show the Threat
        # Analyst reading it (chunk, embed, extract) before any threat is discovered.
        run_id = await _open_training_run(session_factory, document_id, doc_facts)
        step = _RunLogger(session_factory, run_id)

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
        headings = list(dict.fromkeys(c.heading for c in chunks if getattr(c, "heading", None)))[:6]
        await step("READ", "done", f"Split into {len(chunks)} chunk(s) ({total_tokens} tokens)",
                   {"phase": "chunk", "chunks": len(chunks), "tokens": total_tokens,
                    "headings": [h[:80] for h in headings]})
        await report("EMBEDDING", 15)

        # 2. Chunk embeddings (batched, progress per batch) ---------------------------
        model = EmbeddingModel.get()
        texts = [embedding_text(title, c) for c in chunks]
        vectors = []
        batch = max(8, settings.EMBEDDING_BATCH_SIZE)
        for i in range(0, len(texts), batch):
            vectors.extend(await asyncio.to_thread(model.embed_documents, texts[i:i + batch]))
            await report("EMBEDDING", 15 + int(25 * min(1.0, (i + batch) / len(texts))))
        await step("READ", "done", f"Embedded {len(vectors)} chunk(s) with {model.model_name}",
                   {"phase": "embed", "chunks": len(vectors), "model": model.model_name})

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

        n_ent = sum(len(e.entities) for e in extractions)
        n_rel = sum(len(e.relations) for e in extractions)
        sample = list(dict.fromkeys(ent.name for e in extractions for ent in e.entities))[:8]
        await step("READ", "done", f"Extracted {n_ent} entities and {n_rel} relationships ({method})",
                   {"phase": "extract", "entities": n_ent, "relations": n_rel, "method": method,
                    "sample": [x[:48] for x in sample]})

        # 3b. Threat-pattern learning: turn the document into validated detection logic -----
        await report("LEARNING", 81)
        learn_runtime = runtime
        if learn_runtime is None and not force_heuristic and settings.RAG_LLM_EXTRACTION:
            from app.llm.runtime import resolve_runtime_config

            resolved = await resolve_runtime_config()
            learn_runtime = None if resolved.is_offline else resolved
        from app.learning.store import draft_patterns, replace_document_patterns

        await report.check()
        run_id, catalog = await _discover_threats(session_factory, document_id, title, content, learn_runtime,
                                                  run_id=run_id, guard=report)
        pattern_drafts, learning_report = await draft_patterns(title, content, learn_runtime, catalog)
        await report("GRAPH", 84)

        # 4. Persist chunks + merge graph (single transaction, advisory lock) ---------
        async with session_factory() as session:
            await _acquire_graph_lock(session)
            await report.check(session)  # under the graph lock: a stop cannot interleave with the merge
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
        await step("INDEX", "done",
                   f"Knowledge graph updated: {n_entities} node(s), {n_relations} edge(s), {n_patterns} detection pattern(s)",
                   {"phase": "graph", "entities": n_entities, "relations": n_relations, "patterns": n_patterns})

        # 5. Publish the retrieval index (includes this doc before it flips to INDEXED)
        async with session_factory() as session:
            await _acquire_graph_lock(session)
            await report.check(session)
            index = await rebuild_from_db(session, include_document_ids=[document_id])
            doc = await session.get(KnowledgeDocument, document_id)
            doc.status = DOC_STATUS_INDEXED
            doc.is_embedded = True
            doc.training_stage = "INDEXED"
            doc.training_progress = 100
            doc.trained_at = _now()
            doc.faiss_index_version = index.version[:64]
            await session.commit()
        await step("INDEX", "done", "Indexed: the document is now retrievable by every agent",
                   {"phase": "index", "chunks": len(chunks)})

        # 6. Threat Emulation Lab: record the detections, then build emulations in the background
        learning_report["pipeline_run_id"] = await _start_emulation(session_factory, run_id, document_id)

        elapsed = round(time.perf_counter() - started, 2)
        logger.info("Trained document %s: %d chunks, %d entities, %d relations, %d patterns via %s in %.2fs",
                    document_id, len(chunks), n_entities, n_relations, n_patterns, method, elapsed)
        return {"document_id": document_id, "status": DOC_STATUS_INDEXED, "chunks": len(chunks),
                "entities": n_entities, "relations": n_relations, "patterns": n_patterns,
                "learning": learning_report, "extraction_method": method,
                "embedding_model": model.model_name, "seconds": elapsed}
    except TrainingCancelled:
        logger.info("Training of %s stopped by an administrator; its work was rolled back", document_id)
        return {"document_id": document_id, "status": "CANCELLED"}
    except Exception as exc:
        message = str(exc) if isinstance(exc, PipelineError) else f"{exc.__class__.__name__}: {exc}"
        logger.exception("Training failed for document %s", document_id)
        await _fail_pipeline_runs(session_factory, document_id, message)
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


class _RunLogger:
    """Appends a step to the training run in its own short transaction (visible to pollers).
    Logging must never break training, so failures are only logged."""

    def __init__(self, session_factory: async_sessionmaker, run_id: Optional[str]):
        self.session_factory = session_factory
        self.run_id = run_id

    async def __call__(self, stage: str, status: str, message: str, data: Optional[Dict[str, Any]] = None) -> None:
        if not self.run_id:
            return
        try:
            from app.emulation import service as emu_svc

            async with self.session_factory() as session:
                run = await session.get(ThreatPipelineRun, self.run_id)
                if run is None or run.status == RUN_CANCELLED:
                    return
                emu_svc.log_step(run, stage, status, message, data=data)
                await session.commit()
        except Exception:  # pragma: no cover - DB hiccup
            logger.exception("Could not log %s step for run %s", stage, self.run_id)


async def _open_training_run(session_factory: async_sessionmaker, document_id: str,
                             facts: Dict[str, Any]) -> Optional[str]:
    try:
        from app.emulation import service as emu_svc

        async with session_factory() as session:
            run = await emu_svc.new_run(session, "TRAINING", document_id=document_id)
            pages = f", {facts['pages']} page(s)" if facts.get("pages") else ""
            emu_svc.log_step(run, "READ", "running",
                             f"Threat Analyst opened \"{facts.get('document', 'the document')}\"{pages}",
                             data={k: v for k, v in facts.items() if v is not None})
            await session.commit()
            return run.id
    except Exception:  # pragma: no cover - never fail training for the timeline
        logger.exception("Could not open the training run for %s", document_id)
        return None


async def _discover_threats(session_factory: async_sessionmaker, document_id: str, title: str, content: str,
                            runtime, run_id: Optional[str] = None,
                            guard: Optional[ProgressReporter] = None) -> Tuple[Optional[str], Any]:
    """Threat Analyst: find the attack techniques the document teaches. New ones become LEARNED
    threats (their detections go live once validated); returns the pipeline run and catalogue."""
    from app.emulation import service as emu_svc
    from app.threats.catalog import refresh as refresh_catalog

    async with session_factory() as session:
        run = await session.get(ThreatPipelineRun, run_id) if run_id else None
        if run is None:
            run = await emu_svc.new_run(session, "TRAINING", document_id=document_id)
        run_id = run.id
        catalog = await refresh_catalog(session)
        emu_svc.log_step(run, "DISCOVER", "running", "Threat Analyst is looking for attack techniques"
                         + ("" if runtime else " (offline: known threats only)"))
        await session.commit()
    discovered: List[Dict[str, Any]] = []
    note = ""
    analyst = "ok" if runtime is not None else "offline"
    if runtime is not None:
        from app.emulation.agents import AgentError, agent_label, discover_threats

        try:
            discovered = await discover_threats(runtime, title, content, catalog)
        except AgentError as exc:
            note = f" (Threat Analyst unavailable: {exc}; known threats only)"
            analyst = f"unavailable: {str(exc)[:160]}"
        except Exception as exc:  # never fail training because discovery failed
            note = f" (Threat Analyst failed: {exc.__class__.__name__}; known threats only)"
            analyst = f"failed: {exc.__class__.__name__}"
    async with session_factory() as session:
        if guard is not None:
            await guard.check(session)  # a stop during the (long) AI call: write nothing
        learned_by = f"threat-analyst:{runtime.label}" if runtime is not None else "heuristic"
        new_keys, updated = await emu_svc.upsert_discovered(session, discovered, document_id, title, learned_by)
        catalog = await refresh_catalog(session)
        run = await session.get(ThreatPipelineRun, run_id)
        parts = []
        if new_keys:
            parts.append(f"new threat(s) learned: {', '.join(new_keys)}")
        if updated:
            parts.append(f"known threat(s) described: {', '.join(updated)}")
        emu_svc.log_step(run, "DISCOVER", "done", ("; ".join(parts) or "no attack techniques recognised by the AI") + note,
                         data={"new": list(new_keys), "known": list(updated), "document": title[:200],
                               "names": {d.get("key"): d.get("name") for d in discovered if d.get("key")}})
        run.summary = {**(run.summary or {}), "new_threats": new_keys, "known_threats": updated, "analyst": analyst}
        await session.commit()
    return run_id, catalog


async def _start_emulation(session_factory: async_sessionmaker, run_id: Optional[str], document_id: str) -> Optional[str]:
    if not run_id:
        return None
    from sqlalchemy import func

    from app.emulation import service as emu_svc
    from app.models.threat import Threat
    from app.models.threat_pattern import ThreatPattern

    async with session_factory() as session:
        run = await session.get(ThreatPipelineRun, run_id)
        if run is None or run.status == RUN_CANCELLED:
            return None
        rows = (await session.execute(
            select(Threat.id, Threat.key, func.count(ThreatPattern.id))
            .join(ThreatPattern, ThreatPattern.threat_id == Threat.id)
            .where(ThreatPattern.document_id == document_id, ThreatPattern.status == "ACTIVE")
            .group_by(Threat.id, Threat.key))).all()
        new_keys = set((run.summary or {}).get("new_threats") or [])
        new_ids = [i for (i,) in (await session.execute(select(Threat.id).where(Threat.key.in_(new_keys)))).all()] \
            if new_keys else []
        detail = ", ".join(f"{k} ({n})" for _, k, n in rows) or "none"
        emu_svc.log_step(run, "DETECT", "done", f"Detections validated and live: {detail}",
                         data={"threats": [{"key": k, "count": int(n)} for _, k, n in rows]})
        run.summary = {**(run.summary or {}), "threat_ids": sorted({r[0] for r in rows} | set(new_ids))}
        await session.commit()
    try:
        from app.workers.tasks import build_emulations_task

        build_emulations_task.delay(run_id)
    except Exception as exc:  # broker down: leave a visible, retryable state
        async with session_factory() as session:
            run = await session.get(ThreatPipelineRun, run_id)
            emu_svc.log_step(run, "EMULATE", "failed", f"Could not queue the emulation build: {exc.__class__.__name__}")
            run.status = "FAILED"
            await session.commit()
    return run_id


async def _fail_pipeline_runs(session_factory: async_sessionmaker, document_id: str, message: str) -> None:
    try:
        from app.emulation import service as emu_svc

        async with session_factory() as session:
            runs = (await session.execute(select(ThreatPipelineRun).where(
                ThreatPipelineRun.document_id == document_id,
                ThreatPipelineRun.status == "RUNNING"))).scalars().all()
            for run in runs:
                emu_svc.log_step(run, "FAILED", "failed", f"Training failed: {message[:300]}")
                run.status = "FAILED"
            await session.commit()
    except Exception:  # pragma: no cover
        logger.exception("Could not mark pipeline runs failed for %s", document_id)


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


async def stop_training(document_id: str, session_factory: async_sessionmaker, by: str) -> Dict[str, Any]:
    """Stop a document's training and undo everything it did.

    The rollback happens here, immediately (so it works even if the worker died). The worker
    checks its token at every step and under the graph lock, so it cannot write after this.
    Undone: chunks and embeddings, the document's graph contribution, its learned detections,
    threats first learned by this training, their emulations, its evidence on known threats and
    any unapproved emulation the run built. The document goes back to an untrained draft and the
    pipeline run is kept, marked CANCELLED, as the audit trail.
    """
    from app.emulation import service as emu_svc
    from app.models.threat import Emulation, Threat
    from app.models.threat_pattern import ThreatPattern

    removed: Dict[str, Any] = {}
    async with session_factory() as session:
        await _acquire_graph_lock(session)
        doc = await session.get(KnowledgeDocument, document_id)
        if doc is None:
            raise PipelineError("Document not found")
        # FOR UPDATE: the emulation build locks the run before it writes, so a stop and a write never interleave
        runs = (await session.execute(select(ThreatPipelineRun).where(
            ThreatPipelineRun.document_id == document_id, ThreatPipelineRun.status == "RUNNING").with_for_update())).scalars().all()
        training = doc.status in (DOC_STATUS_QUEUED, DOC_STATUS_PROCESSING)
        if not training and not runs:
            raise PipelineError("This document is not being trained")

        new_keys: List[str] = []
        emulation_ids: List[str] = []
        for run in runs:
            new_keys += list((run.summary or {}).get("new_threats") or [])
            emulation_ids += list((run.summary or {}).get("emulation_ids") or [])
        # unapproved emulations this run built (for threats that stay)
        n_emus = 0
        if emulation_ids:
            res = await session.execute(delete(Emulation).where(
                Emulation.id.in_(emulation_ids), Emulation.status != "APPROVED"))
            n_emus = res.rowcount or 0
        # threats this training discovered (cascades their emulations and runs)
        gone_threats: List[str] = []
        if new_keys:
            rows = (await session.execute(select(Threat).where(
                Threat.key.in_(new_keys), Threat.first_document_id == document_id, Threat.source == "LEARNED"))).scalars().all()
            for t in rows:
                gone_threats.append(t.key)
                await session.delete(t)
        # the document's evidence on threats that stay
        for t in (await session.execute(select(Threat))).scalars().all():
            ev = [e for e in (t.evidence or []) if e.get("document_id") != document_id]
            if len(ev) != len(t.evidence or []):
                t.evidence = ev
        # learned detections (including detections refined during the emulation build)
        res = await session.execute(delete(ThreatPattern).where(ThreatPattern.document_id == document_id))
        n_patterns = res.rowcount or 0
        n_ent, n_rel = await remove_document_contribution(session, document_id)

        removed = {"threats": gone_threats, "emulations": n_emus, "detections": n_patterns,
                   "entities": n_ent, "relations": n_rel}
        for run in runs:
            run.status = RUN_CANCELLED
            emu_svc.log_step(run, "CANCELLED", "done",
                             f"Training stopped by {by}: every change was rolled back"
                             + (f" (removed threats: {', '.join(gone_threats)})" if gone_threats else ""),
                             data={"by": by, **removed})
        removed["runs"] = [r.id for r in runs]

        doc.status = DOC_STATUS_DRAFT
        doc.training_stage = STAGE_CANCELLED
        doc.training_progress = 0
        doc.training_error = None
        doc.training_started_at = None   # invalidates the worker's token
        doc.is_embedded = False
        doc.chunk_count = 0
        doc.entity_count = 0
        doc.relation_count = 0
        doc.pattern_count = 0
        doc.trained_at = None
        await session.commit()
    async with session_factory() as session:
        await rebuild_from_db(session)
    logger.info("Training of %s stopped by %s and rolled back: %s", document_id, by, removed)
    return removed


async def delete_document(document_id: str, session_factory: async_sessionmaker) -> None:
    async with session_factory() as session:
        await _acquire_graph_lock(session)
        await remove_document_contribution(session, document_id)
        await session.execute(delete(KnowledgeDocument).where(KnowledgeDocument.id == document_id))
        await session.commit()
    async with session_factory() as session:
        await rebuild_from_db(session)
