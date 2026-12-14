"""Graph-augmented retrieval with LightRAG's query modes.

* ``naive``  – vector search over chunks only.
* ``local``  – low-level: query -> matching entities (vector + exact identifier match)
               -> their 1-hop relations -> the chunks those entities came from.
* ``global`` – high-level: query -> matching relations (themes/keywords)
               -> endpoint entities -> the chunks those relations came from.
* ``hybrid`` – local + global.
* ``mix``    – hybrid + naive (default; best recall for agent grounding).

Candidate chunks are fused with Reciprocal Rank Fusion over (a) direct chunk similarity and
(b) graph support, which is scale-free and therefore robust across embedding models whose
cosine ranges differ.  No LLM call is made at query time (agents call this on every run),
keywords are derived from exact identifier matches plus the query embedding.
"""
from __future__ import annotations

import time
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

import numpy as np

from app.rag.embeddings import EmbeddingModel
from app.rag.extraction import _find_mentions, normalize_entity_key
from app.rag.index import RagIndex, get_index

MODES = ("naive", "local", "global", "hybrid", "mix")
_RRF_K = 60


@dataclass
class RetrievalResult:
    query: str
    mode: str
    chunks: List[Dict[str, Any]] = field(default_factory=list)
    entities: List[Dict[str, Any]] = field(default_factory=list)
    relations: List[Dict[str, Any]] = field(default_factory=list)
    latency_ms: float = 0.0
    embedding_model: str = ""
    index_version: str = ""
    # Trace of how the result was found (used by the live graph explorer):
    # low-level = exact identifiers in the query; high-level = themes of the best relations.
    low_level_keywords: List[str] = field(default_factory=list)
    high_level_keywords: List[str] = field(default_factory=list)

    def as_dict(self) -> Dict[str, Any]:
        return {
            "query": self.query, "mode": self.mode, "chunks": self.chunks,
            "entities": self.entities, "relations": self.relations,
            "latency_ms": self.latency_ms, "embedding_model": self.embedding_model,
            "index_version": self.index_version,
            "low_level_keywords": self.low_level_keywords,
            "high_level_keywords": self.high_level_keywords,
        }

    def context_block(self, max_entities: int = 8, max_relations: int = 8) -> str:
        """Compact knowledge-graph context for LLM prompts (LightRAG-style)."""
        lines: List[str] = []
        if self.entities:
            lines.append("Entities:")
            for e in self.entities[:max_entities]:
                lines.append(f"- {e['name']} ({e['type']}): {e['description'][:220]}")
        if self.relations:
            lines.append("Relationships:")
            for r in self.relations[:max_relations]:
                lines.append(f"- {r['src']} <-> {r['tgt']} [{r['keywords']}]: {r['description'][:200]}")
        return "\n".join(lines)


def _top(scores: np.ndarray, k: int) -> List[int]:
    if scores.size == 0 or k <= 0:
        return []
    k = min(k, scores.size)
    part = np.argpartition(-scores, k - 1)[:k]
    return part[np.argsort(-scores[part])].tolist()


def _edge_rank(index: RagIndex, r_pos: int, from_entity: str) -> tuple:
    """Rank a 1-hop edge by weight, then by the degree of the entity at the other end."""
    relation = index.relations[r_pos]
    other = relation["tgt_id"] if relation["src_id"] == from_entity else relation["src_id"]
    other_pos = index.entity_pos.get(other)
    degree = index.entities[other_pos].get("degree", 0) if other_pos is not None else 0
    return (relation["weight"], degree)


def retrieve(
    query: str,
    mode: str = "mix",
    top_k: int = 5,
    entity_top_k: int = 12,
    relation_top_k: int = 12,
    threshold: float = 0.0,
    index: Optional[RagIndex] = None,
) -> RetrievalResult:
    started = time.perf_counter()
    mode = mode if mode in MODES else "mix"
    index = index or get_index()
    result = RetrievalResult(query=query, mode=mode, embedding_model=index.embedding_model,
                             index_version=index.version)
    if index.is_empty or not query.strip():
        result.latency_ms = round((time.perf_counter() - started) * 1000, 2)
        return result

    model = EmbeddingModel.get()
    if model.model_name != index.embedding_model or model.dim != index.dim:
        # Snapshot built with another model (e.g. hash fallback in tests): cannot compare.
        result.latency_ms = round((time.perf_counter() - started) * 1000, 2)
        return result
    q = model.embed_query(query)

    chunk_scores = index.chunk_vecs @ q if index.chunk_vecs.size else np.zeros(0)
    vector_rank: Dict[int, int] = {}
    graph_support: Dict[int, float] = defaultdict(float)
    graph_rank: Dict[int, int] = {}

    use_local = mode in ("local", "hybrid", "mix")
    use_global = mode in ("global", "hybrid", "mix")
    use_naive = mode in ("naive", "mix")

    # ---- low-level keywords: exact identifiers in the query (T1110, CVE-..., LockBit, IPs)
    entity_hits: Dict[int, float] = {}
    # How each entity / relation was reached: exact | semantic | relation  and  semantic | neighbour
    entity_origin: Dict[int, str] = {}
    relation_origin: Dict[int, tuple] = {}
    if use_local and index.entities:
        entity_scores = index.entity_vecs @ q
        for pos in _top(entity_scores, entity_top_k):
            entity_hits[pos] = float(entity_scores[pos])
            entity_origin[pos] = "semantic"
        for name, _etype, _pos in _find_mentions(query):
            pos = index.entity_by_key.get(normalize_entity_key(name))
            if pos is not None:
                entity_hits[pos] = max(entity_hits.get(pos, 0.0), 1.0)  # exact match wins
                entity_origin[pos] = "exact"
                if index.entities[pos]["name"] not in result.low_level_keywords:
                    result.low_level_keywords.append(index.entities[pos]["name"])

    relation_hits: Dict[int, float] = {}
    if use_global and index.relations:
        relation_scores = index.relation_vecs @ q
        for pos in _top(relation_scores, relation_top_k):
            relation_hits[pos] = float(relation_scores[pos])
            relation_origin[pos] = ("semantic", None)
        for pos in _top(relation_scores, 3):
            for kw in str(index.relations[pos]["keywords"]).split(","):
                kw = kw.strip()
                if kw and kw not in result.high_level_keywords:
                    result.high_level_keywords.append(kw)

    # local: entity -> 1-hop relations (ranked by degree & weight, LightRAG-style)
    if entity_hits:
        for e_pos, e_score in list(entity_hits.items()):
            entity = index.entities[e_pos]
            for c_id in entity["chunk_ids"]:
                c_pos = index.chunk_pos.get(c_id)
                if c_pos is not None:
                    graph_support[c_pos] = max(graph_support[c_pos], e_score)
            neighbours = sorted(
                index.adjacency.get(entity["id"], []),
                key=lambda r_pos: _edge_rank(index, r_pos, entity["id"]),
                reverse=True,
            )[:4]
            for r_pos in neighbours:
                if r_pos not in relation_hits:
                    relation_hits[r_pos] = e_score * 0.9
                    relation_origin[r_pos] = ("neighbour", entity["id"])

    # global: relation -> endpoint entities + source chunks
    for r_pos, r_score in list(relation_hits.items()):
        relation = index.relations[r_pos]
        for c_id in relation["chunk_ids"]:
            c_pos = index.chunk_pos.get(c_id)
            if c_pos is not None:
                graph_support[c_pos] = max(graph_support[c_pos], r_score * 0.95)
        if use_global:
            for end in (relation["src_id"], relation["tgt_id"]):
                e_pos = index.entity_pos.get(end)
                if e_pos is not None and e_pos not in entity_hits:
                    entity_hits[e_pos] = r_score * 0.9
                    entity_origin[e_pos] = "relation"

    candidate_k = max(top_k * 4, 20)
    if use_naive:
        for rank, c_pos in enumerate(_top(chunk_scores, candidate_k)):
            vector_rank[c_pos] = rank
    if graph_support:
        ordered = sorted(graph_support.items(), key=lambda kv: kv[1], reverse=True)[:candidate_k]
        for rank, (c_pos, _) in enumerate(ordered):
            graph_rank[c_pos] = rank
        if not use_naive:  # graph-only modes still order candidates by their own similarity
            by_sim = sorted(graph_rank, key=lambda p: float(chunk_scores[p]), reverse=True)
            for rank, c_pos in enumerate(by_sim):
                vector_rank[c_pos] = rank

    fused: Dict[int, float] = defaultdict(float)
    for c_pos, rank in vector_rank.items():
        fused[c_pos] += 1.0 / (_RRF_K + rank)
    for c_pos, rank in graph_rank.items():
        fused[c_pos] += 1.0 / (_RRF_K + rank)

    for c_pos, _ in sorted(fused.items(), key=lambda kv: kv[1], reverse=True):
        similarity = float(chunk_scores[c_pos])
        if similarity < threshold:
            continue
        chunk = index.chunks[c_pos]
        via = [name for name, hit in (("vector", c_pos in vector_rank and use_naive),
                                      ("graph", c_pos in graph_rank)) if hit]
        result.chunks.append({
            "chunk_id": chunk["id"], "document_id": chunk["document_id"], "title": chunk["title"],
            "category": chunk["category"], "source": chunk.get("source"), "text": chunk["text"],
            "heading": chunk.get("heading"), "chunk_order": chunk.get("order"),
            "relevance_score": round(similarity, 4), "retrieval": "+".join(via) or "vector",
        })
        if len(result.chunks) >= top_k:
            break

    for e_pos, score in sorted(entity_hits.items(), key=lambda kv: kv[1], reverse=True)[:entity_top_k]:
        e = index.entities[e_pos]
        result.entities.append({
            "id": e["id"], "name": e["name"], "type": e["type"], "description": e["description"],
            "degree": e.get("degree", 0), "score": round(score, 4),
            "match": entity_origin.get(e_pos, "semantic"),
        })
    for r_pos, score in sorted(relation_hits.items(), key=lambda kv: kv[1], reverse=True)[:relation_top_k]:
        r = index.relations[r_pos]
        via, from_entity = relation_origin.get(r_pos, ("semantic", None))
        result.relations.append({
            "id": r["id"], "src": r["src"], "tgt": r["tgt"], "keywords": r["keywords"],
            "description": r["description"], "weight": r["weight"], "score": round(score, 4),
            "src_id": r["src_id"], "tgt_id": r["tgt_id"], "via": via, "from_entity_id": from_entity,
        })
    # Which retrieved entities / relations support each chunk (for the live trace).
    entity_ids_by_chunk: Dict[str, List[str]] = defaultdict(list)
    for e in result.entities:
        e_pos = index.entity_pos.get(e["id"])
        if e_pos is not None:
            for c_id in index.entities[e_pos]["chunk_ids"]:
                entity_ids_by_chunk[c_id].append(e["id"])
    for chunk in result.chunks:
        chunk["entity_ids"] = entity_ids_by_chunk.get(chunk["chunk_id"], [])
    result.latency_ms = round((time.perf_counter() - started) * 1000, 2)
    return result
