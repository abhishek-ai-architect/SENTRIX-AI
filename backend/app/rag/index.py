"""In-memory dual-level retrieval index (chunk / entity / relation vectors + graph adjacency).

* Source of truth: Postgres (``knowledge_chunks`` / ``knowledge_entities`` / ``knowledge_relations``).
* Snapshot: ``rag_index.npz`` + ``rag_meta.json`` in ``RAG_INDEX_PATH`` (a volume shared by the
  API and the Celery worker).  The writer publishes atomically (temp file + ``os.replace``)
  and bumps ``rag_index.version``; readers compare the version on each query (one tiny file
  read) and hot-reload, so a document trained by the worker is searchable in the API
  immediately without a restart.
* Matrices are L2-normalized float32, so cosine similarity is a single mat-vec product —
  exact search, comfortably sub-millisecond for tens of thousands of vectors.
"""
from __future__ import annotations

import contextlib
import json
import logging
import os
import threading
import time
import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any, Dict, Iterable, List, Optional

import numpy as np
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.rag.embeddings import EmbeddingModel, from_bytes
from app.rag.extraction import normalize_entity_key

logger = logging.getLogger("sentrix.rag.index")

INDEX_FILE = "rag_index.npz"
META_FILE = "rag_meta.json"
VERSION_FILE = "rag_index.version"
LOCK_FILE = ".rag_index.lock"
LEGACY_FILES = ("sentrix_faiss.bin.npy", "sentrix_meta.json")


@dataclass
class RagIndex:
    version: str = "empty"
    embedding_model: str = ""
    dim: int = 0
    built_at: float = 0.0
    chunk_vecs: np.ndarray = field(default_factory=lambda: np.zeros((0, 0), dtype=np.float32))
    entity_vecs: np.ndarray = field(default_factory=lambda: np.zeros((0, 0), dtype=np.float32))
    relation_vecs: np.ndarray = field(default_factory=lambda: np.zeros((0, 0), dtype=np.float32))
    chunks: List[Dict[str, Any]] = field(default_factory=list)
    entities: List[Dict[str, Any]] = field(default_factory=list)
    relations: List[Dict[str, Any]] = field(default_factory=list)
    # derived lookups
    chunk_pos: Dict[str, int] = field(default_factory=dict)
    entity_pos: Dict[str, int] = field(default_factory=dict)
    entity_by_key: Dict[str, int] = field(default_factory=dict)
    adjacency: Dict[str, List[int]] = field(default_factory=dict)

    def finalize(self) -> "RagIndex":
        self.chunk_pos = {c["id"]: i for i, c in enumerate(self.chunks)}
        self.entity_pos = {e["id"]: i for i, e in enumerate(self.entities)}
        self.entity_by_key = {normalize_entity_key(e["name"]): i for i, e in enumerate(self.entities)}
        adjacency: Dict[str, List[int]] = defaultdict(list)
        for i, r in enumerate(self.relations):
            adjacency[r["src_id"]].append(i)
            adjacency[r["tgt_id"]].append(i)
        self.adjacency = dict(adjacency)
        for e in self.entities:
            e["degree"] = len(self.adjacency.get(e["id"], []))
        return self

    @property
    def is_empty(self) -> bool:
        return not self.chunks

    def stats(self) -> Dict[str, Any]:
        return {
            "version": self.version,
            "embedding_model": self.embedding_model,
            "dimension": self.dim,
            "chunks": len(self.chunks),
            "entities": len(self.entities),
            "relations": len(self.relations),
            "built_at": self.built_at,
        }


# ---------------------------------------------------------------- process-local cache
_current: Optional[RagIndex] = None
_cache_lock = threading.Lock()


def _paths() -> Dict[str, str]:
    base = settings.RAG_INDEX_PATH
    return {
        "dir": base,
        "index": os.path.join(base, INDEX_FILE),
        "meta": os.path.join(base, META_FILE),
        "version": os.path.join(base, VERSION_FILE),
        "lock": os.path.join(base, LOCK_FILE),
    }


def _read_version() -> Optional[str]:
    try:
        with open(_paths()["version"], "r", encoding="utf-8") as fh:
            return fh.read().strip() or None
    except OSError:
        return None


def get_index() -> RagIndex:
    """Return the current index, hot-reloading if another process published a new one."""
    global _current
    on_disk = _read_version()
    if _current is not None and (on_disk is None or on_disk == _current.version):
        return _current
    with _cache_lock:
        if _current is not None and on_disk == _current.version:
            return _current
        loaded = _load_snapshot()
        _current = loaded if loaded is not None else (_current or RagIndex())
        return _current


def set_index(index: RagIndex) -> None:
    """Install an index directly (tests / in-process rebuild)."""
    global _current
    with _cache_lock:
        _current = index.finalize()


def _load_snapshot() -> Optional[RagIndex]:
    paths = _paths()
    try:
        with open(paths["meta"], "r", encoding="utf-8") as fh:
            meta = json.load(fh)
        arrays = np.load(paths["index"])
        index = RagIndex(
            version=meta["version"],
            embedding_model=meta["embedding_model"],
            dim=int(meta["dim"]),
            built_at=float(meta.get("built_at", 0.0)),
            chunk_vecs=arrays["chunks"],
            entity_vecs=arrays["entities"],
            relation_vecs=arrays["relations"],
            chunks=meta["chunks"],
            entities=meta["entities"],
            relations=meta["relations"],
        ).finalize()
        logger.info("Loaded RAG index %s (%d chunks, %d entities, %d relations)",
                    index.version, len(index.chunks), len(index.entities), len(index.relations))
        return index
    except FileNotFoundError:
        return None
    except Exception as exc:
        logger.warning("Could not load RAG index snapshot: %s", exc)
        return None


@contextlib.contextmanager
def index_write_lock():
    """Cross-process (and cross-container, shared volume) exclusive lock for publishing."""
    paths = _paths()
    os.makedirs(paths["dir"], exist_ok=True)
    handle = open(paths["lock"], "a+")
    try:
        try:
            import fcntl

            fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
        except ImportError:  # pragma: no cover - Windows dev hosts
            pass
        yield
    finally:
        try:
            import fcntl

            fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
        except ImportError:  # pragma: no cover
            pass
        handle.close()


def _stack(vectors: List[np.ndarray], dim: int) -> np.ndarray:
    if not vectors:
        return np.zeros((0, dim), dtype=np.float32)
    return np.vstack(vectors).astype(np.float32)


def publish(index: RagIndex) -> RagIndex:
    """Atomically write the snapshot and bump the version file."""
    paths = _paths()
    os.makedirs(paths["dir"], exist_ok=True)
    tmp_suffix = f".tmp-{uuid.uuid4().hex[:8]}"
    np.savez(paths["index"] + tmp_suffix + ".npz", chunks=index.chunk_vecs,
             entities=index.entity_vecs, relations=index.relation_vecs)
    os.replace(paths["index"] + tmp_suffix + ".npz", paths["index"])
    meta = {
        "version": index.version, "embedding_model": index.embedding_model, "dim": index.dim,
        "built_at": index.built_at, "chunks": index.chunks, "entities": index.entities,
        "relations": index.relations,
    }
    with open(paths["meta"] + tmp_suffix, "w", encoding="utf-8") as fh:
        json.dump(meta, fh, ensure_ascii=False)
    os.replace(paths["meta"] + tmp_suffix, paths["meta"])
    with open(paths["version"] + tmp_suffix, "w", encoding="utf-8") as fh:
        fh.write(index.version)
    os.replace(paths["version"] + tmp_suffix, paths["version"])
    for legacy in LEGACY_FILES:
        with contextlib.suppress(OSError):
            os.remove(os.path.join(paths["dir"], legacy))
    set_index(index)
    return index


async def rebuild_from_db(session: AsyncSession,
                          include_document_ids: Iterable[str] = ()) -> RagIndex:
    """Rebuild the snapshot from Postgres (INDEXED docs plus ``include_document_ids``).

    The write lock spans read *and* publish so concurrent rebuilds serialize and the last
    published snapshot always reflects the latest committed database state.
    """
    with index_write_lock():
        return await _rebuild_locked(session, include_document_ids)


async def _rebuild_locked(session: AsyncSession, include_document_ids: Iterable[str]) -> RagIndex:
    from app.models.knowledge import (
        DOC_STATUS_INDEXED,
        DOC_STATUS_PROCESSING,
        KnowledgeChunk,
        KnowledgeDocument,
        KnowledgeEntity,
        KnowledgeRelation,
    )

    model = EmbeddingModel.get()
    include = set(include_document_ids)
    started = time.perf_counter()

    docs = (await session.execute(
        select(KnowledgeDocument.id, KnowledgeDocument.title, KnowledgeDocument.category,
               KnowledgeDocument.source_reference, KnowledgeDocument.status,
               KnowledgeDocument.training_stage)
        .where(KnowledgeDocument.is_active.is_(True))
    )).all()
    # Documents whose chunks/graph are committed but not yet flipped to INDEXED (stage
    # INDEXING) are included too, so a concurrent rebuild can never drop them.
    eligible = {
        d.id: d for d in docs
        if d.status == DOC_STATUS_INDEXED
        or (d.status == DOC_STATUS_PROCESSING and d.training_stage == "INDEXING")
        or d.id in include
    }

    chunk_meta, chunk_vecs = [], []
    if eligible:
        rows = (await session.execute(
            select(KnowledgeChunk.id, KnowledgeChunk.document_id, KnowledgeChunk.chunk_order,
                   KnowledgeChunk.content, KnowledgeChunk.heading, KnowledgeChunk.token_count,
                   KnowledgeChunk.embedding)
            .where(KnowledgeChunk.document_id.in_(list(eligible)),
                   KnowledgeChunk.embedding_model == model.model_name)
            .order_by(KnowledgeChunk.document_id, KnowledgeChunk.chunk_order)
        )).all()
        for r in rows:
            vec = from_bytes(r.embedding, model.dim)
            if vec is None:
                continue
            doc = eligible[r.document_id]
            chunk_meta.append({
                "id": r.id, "document_id": r.document_id, "title": doc.title,
                "category": doc.category, "source": doc.source_reference, "text": r.content,
                "heading": r.heading, "order": r.chunk_order, "tokens": r.token_count,
            })
            chunk_vecs.append(vec)

    live_docs = set(eligible)
    live_chunks = {c["id"] for c in chunk_meta}

    entity_meta, entity_vecs = [], []
    for e in (await session.execute(
        select(KnowledgeEntity).where(KnowledgeEntity.embedding_model == model.model_name)
    )).scalars():
        vec = from_bytes(e.embedding, model.dim)
        chunk_ids = [c for c in (e.source_chunk_ids or []) if c in live_chunks]
        if vec is None or not chunk_ids:
            continue
        entity_meta.append({
            "id": e.id, "name": e.name, "type": e.entity_type, "description": e.description,
            "chunk_ids": chunk_ids,
            "document_ids": [d for d in (e.document_ids or []) if d in live_docs],
        })
        entity_vecs.append(vec)
    live_entities = {e["id"] for e in entity_meta}

    relation_meta, relation_vecs = [], []
    for r in (await session.execute(
        select(KnowledgeRelation).where(KnowledgeRelation.embedding_model == model.model_name)
    )).scalars():
        vec = from_bytes(r.embedding, model.dim)
        chunk_ids = [c for c in (r.source_chunk_ids or []) if c in live_chunks]
        if vec is None or not chunk_ids or r.src_entity_id not in live_entities \
                or r.tgt_entity_id not in live_entities:
            continue
        relation_meta.append({
            "id": r.id, "src_id": r.src_entity_id, "tgt_id": r.tgt_entity_id,
            "src": r.src_name, "tgt": r.tgt_name, "keywords": r.keywords,
            "description": r.description, "weight": r.weight, "chunk_ids": chunk_ids,
            "document_ids": [d for d in (r.document_ids or []) if d in live_docs],
        })
        relation_vecs.append(vec)

    index = RagIndex(
        version=f"{int(time.time() * 1000)}-{uuid.uuid4().hex[:6]}",
        embedding_model=model.model_name,
        dim=model.dim,
        built_at=time.time(),
        chunk_vecs=_stack(chunk_vecs, model.dim),
        entity_vecs=_stack(entity_vecs, model.dim),
        relation_vecs=_stack(relation_vecs, model.dim),
        chunks=chunk_meta,
        entities=entity_meta,
        relations=relation_meta,
    )
    publish(index)
    logger.info("Published RAG index %s: %d chunks, %d entities, %d relations in %.0f ms",
                index.version, len(chunk_meta), len(entity_meta), len(relation_meta),
                (time.perf_counter() - started) * 1000)
    return index
