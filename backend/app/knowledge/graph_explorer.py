"""Knowledge-graph explorer views, served from the live retrieval index.

Reading the in-memory index (not raw tables) means the explorer shows exactly the graph
the agents retrieve from: only INDEXED documents, current embedding model, no orphans.
"""
from __future__ import annotations

from typing import Dict, Iterable, List, Optional, Set

from app.core.exceptions import NotFoundException
from app.knowledge.schemas import (
    GraphEntityDetail,
    GraphExplorerDocument,
    GraphExplorerEdge,
    GraphExplorerNode,
    GraphExplorerResponse,
    GraphNeighbour,
    GraphSourceChunk,
)
from app.rag.index import RagIndex, get_index

MAX_NODES = 600


def _documents(index: RagIndex) -> Dict[str, GraphExplorerDocument]:
    docs: Dict[str, GraphExplorerDocument] = {}
    for chunk in index.chunks:
        if chunk["document_id"] not in docs:
            docs[chunk["document_id"]] = GraphExplorerDocument(
                id=chunk["document_id"], title=chunk["title"], category=chunk["category"])
    return docs


def _excerpt(text: str, needle: str, width: int = 320) -> str:
    """Window of ``text`` around the first mention of ``needle`` (whole text if short)."""
    flat = " ".join(text.split())
    if len(flat) <= width:
        return flat
    pos = flat.lower().find(needle.lower())
    if pos < 0:
        return flat[:width].rsplit(" ", 1)[0] + "…"
    start = max(0, pos - width // 3)
    snippet = flat[start:start + width]
    if start > 0:
        snippet = "…" + snippet.split(" ", 1)[-1]
    if start + width < len(flat):
        snippet = snippet.rsplit(" ", 1)[0] + "…"
    return snippet


def explore(
    document_id: Optional[str] = None,
    types: Optional[Iterable[str]] = None,
    query: Optional[str] = None,
    limit: int = 250,
    index: Optional[RagIndex] = None,
    focus: Optional[str] = None,
    depth: int = 1,
) -> GraphExplorerResponse:
    index = index or get_index()
    limit = max(10, min(limit, MAX_NODES))
    type_filter = {t.upper() for t in types} if types else None

    # 1. Filter by document + type
    candidates: List[int] = []
    for pos, entity in enumerate(index.entities):
        if document_id and document_id not in entity.get("document_ids", []):
            continue
        candidates.append(pos)
    type_counts: Dict[str, int] = {}
    for pos in candidates:
        etype = index.entities[pos]["type"]
        type_counts[etype] = type_counts.get(etype, 0) + 1
    if type_filter:
        candidates = [p for p in candidates if index.entities[p]["type"] in type_filter]
    allowed = {index.entities[p]["id"] for p in candidates}

    # 2. Search: direct name/description hits plus their 1-hop neighbourhood
    matched: Set[str] = set()
    if query and query.strip():
        q = query.strip().lower()
        matched = {index.entities[p]["id"] for p in candidates
                   if q in index.entities[p]["name"].lower()}
        if not matched:  # fall back to description hits
            matched = {index.entities[p]["id"] for p in candidates
                       if q in index.entities[p]["description"].lower()}
        keep = set(matched)
        for eid in matched:
            for r_pos in index.adjacency.get(eid, []):
                rel = index.relations[r_pos]
                other = rel["tgt_id"] if rel["src_id"] == eid else rel["src_id"]
                if other in allowed:
                    keep.add(other)
        allowed = keep

    # 2b. Focus: one entity's neighbourhood (1 or 2 hops), regardless of type filter
    if focus:
        if focus not in index.entity_pos:
            raise NotFoundException(f"Graph entity {focus} not found in the trained index")
        frontier, keep = {focus}, {focus}
        for _ in range(max(1, min(depth, 2))):
            nxt: Set[str] = set()
            for eid in frontier:
                for r_pos in index.adjacency.get(eid, []):
                    rel = index.relations[r_pos]
                    nxt.add(rel["tgt_id"] if rel["src_id"] == eid else rel["src_id"])
            nxt -= keep
            keep |= nxt
            frontier = nxt
        allowed, matched = keep, {focus}

    # 3. Rank (search hits first, then degree) and cap at the node limit
    ranked = sorted(
        (index.entity_pos[eid] for eid in allowed),
        key=lambda p: (index.entities[p]["id"] not in matched, -index.entities[p].get("degree", 0),
                       index.entities[p]["name"].lower()),
    )
    total_nodes = len(ranked)
    kept_positions = ranked[:limit]
    kept_ids = {index.entities[p]["id"] for p in kept_positions}

    edges: List[GraphExplorerEdge] = []
    total_edges = 0
    for rel in index.relations:
        if rel["src_id"] in allowed and rel["tgt_id"] in allowed:
            total_edges += 1
            if rel["src_id"] in kept_ids and rel["tgt_id"] in kept_ids:
                edges.append(GraphExplorerEdge(
                    id=rel["id"], source=rel["src_id"], target=rel["tgt_id"],
                    keywords=rel["keywords"], description=rel["description"], weight=rel["weight"]))

    nodes = [
        GraphExplorerNode(
            id=e["id"], name=e["name"], entity_type=e["type"], description=e["description"],
            degree=e.get("degree", 0), chunk_count=len(e.get("chunk_ids", [])),
            document_ids=e.get("document_ids", []), matched=e["id"] in matched,
        )
        for e in (index.entities[p] for p in kept_positions)
    ]
    docs = _documents(index)
    return GraphExplorerResponse(
        nodes=nodes, edges=edges, total_nodes=total_nodes, total_edges=total_edges,
        truncated=total_nodes > len(nodes), type_counts=type_counts,
        documents=sorted(docs.values(), key=lambda d: d.title.lower()),
        index_version=index.version, embedding_model=index.embedding_model,
    )


def entity_detail(entity_id: str, index: Optional[RagIndex] = None) -> GraphEntityDetail:
    index = index or get_index()
    pos = index.entity_pos.get(entity_id)
    if pos is None:
        raise NotFoundException(f"Graph entity {entity_id} not found in the trained index")
    entity = index.entities[pos]

    neighbours: List[GraphNeighbour] = []
    for r_pos in index.adjacency.get(entity_id, []):
        rel = index.relations[r_pos]
        other_id = rel["tgt_id"] if rel["src_id"] == entity_id else rel["src_id"]
        other_pos = index.entity_pos.get(other_id)
        if other_pos is None:
            continue
        other = index.entities[other_pos]
        neighbours.append(GraphNeighbour(
            relation_id=rel["id"], entity_id=other_id, name=other["name"], entity_type=other["type"],
            keywords=rel["keywords"], description=rel["description"], weight=rel["weight"]))
    neighbours.sort(key=lambda n: (-n.weight, n.name.lower()))

    chunks: List[GraphSourceChunk] = []
    for chunk_id in entity.get("chunk_ids", [])[:6]:
        c_pos = index.chunk_pos.get(chunk_id)
        if c_pos is None:
            continue
        chunk = index.chunks[c_pos]
        chunks.append(GraphSourceChunk(
            chunk_id=chunk_id, document_id=chunk["document_id"], title=chunk["title"],
            heading=chunk.get("heading"), excerpt=_excerpt(chunk["text"], entity["name"])))

    docs = _documents(index)
    return GraphEntityDetail(
        id=entity["id"], name=entity["name"], entity_type=entity["type"],
        description=entity["description"], degree=entity.get("degree", 0),
        neighbours=neighbours, chunks=chunks,
        documents=[docs[d] for d in entity.get("document_ids", []) if d in docs],
    )
