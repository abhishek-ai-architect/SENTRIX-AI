"""Ask the knowledge graph: stream the retrieval trace and a grounded answer.

The event stream mirrors what the agents actually do (``retrieve(mode=...)`` followed by an LLM
call), so the explorer can animate it on the graph:

``start`` -> ``keywords`` -> ``entities`` -> ``relations`` -> ``subgraph`` -> ``chunks``
-> ``answer_start`` -> ``answer_delta``* -> ``answer_done`` -> ``done``  (or ``error``)

Every item is real retrieval output: entities carry how they were matched (``exact`` identifier,
``semantic`` similarity, or reached through a ``relation``), relations carry whether they were a
``neighbour`` expansion of a matched entity or a ``semantic`` theme match.
"""
from __future__ import annotations

import asyncio
import logging
import re
import time
from typing import Any, AsyncIterator, Dict, List, Optional, Set

from app.knowledge.graph_explorer import _excerpt
from app.rag.index import RagIndex, get_index
from app.rag.retriever import MODES, RetrievalResult, retrieve

logger = logging.getLogger(__name__)

HEURISTIC_MODEL = "sentrix-heuristic-v1"
_MAX_SUBGRAPH_NODES = 60
ANSWER_MAX_TOKENS = 2500

SYSTEM_PROMPT = (
    "You are the SENTRIX AI knowledge-graph analyst. Answer the analyst's question using ONLY the "
    "retrieved knowledge graph entities, relationships and source chunks provided. "
    "Cite source chunks inline as [1], [2] matching their numbers. Mention entity names exactly as "
    "written in the context so they can be highlighted on the graph. If the context does not answer "
    "the question, say so plainly. Use short paragraphs or bullet points; at most ~180 words."
)


def _node(e: Dict[str, Any], matched: bool) -> Dict[str, Any]:
    return {
        "id": e["id"], "name": e["name"], "entity_type": e["type"], "description": e["description"],
        "degree": e.get("degree", 0), "chunk_count": len(e.get("chunk_ids", [])),
        "document_ids": e.get("document_ids", []), "matched": matched,
    }


def build_subgraph(result: RetrievalResult, index: RagIndex) -> Dict[str, Any]:
    """Retrieved entities + endpoints of retrieved relations, and every edge among them."""
    ids: List[str] = []
    seen: Set[str] = set()

    def add(entity_id: Optional[str]) -> None:
        if entity_id and entity_id not in seen and entity_id in index.entity_pos:
            seen.add(entity_id)
            ids.append(entity_id)

    for e in result.entities:
        add(e["id"])
    for r in result.relations:
        add(r.get("src_id"))
        add(r.get("tgt_id"))
    ids = ids[:_MAX_SUBGRAPH_NODES]
    keep = set(ids)
    seeds = {e["id"] for e in result.entities if e.get("match") in ("exact", "semantic")}
    nodes = [_node(index.entities[index.entity_pos[i]], i in seeds) for i in ids]
    edges = [
        {"id": r["id"], "source": r["src_id"], "target": r["tgt_id"], "keywords": r["keywords"],
         "description": r["description"], "weight": r["weight"]}
        for r in index.relations
        if r["src_id"] in keep and r["tgt_id"] in keep
    ]
    return {"nodes": nodes, "edges": edges}


def _context(result: RetrievalResult) -> str:
    parts: List[str] = []
    if result.entities:
        parts.append("Entities:\n" + "\n".join(
            f"- {e['name']} ({e['type']}): {e['description'][:220]}" for e in result.entities[:10]))
    if result.relations:
        parts.append("Relationships:\n" + "\n".join(
            f"- {r['src']} <-> {r['tgt']} [{r['keywords']}]: {r['description'][:200]}" for r in result.relations[:10]))
    if result.chunks:
        parts.append("Source chunks:\n" + "\n\n".join(
            f"[{i}] {c['title']}{' / ' + c['heading'] if c.get('heading') else ''}\n{c['text'][:1200]}"
            for i, c in enumerate(result.chunks, 1)))
    return "\n\n".join(parts)


_KIND_TEXT = {
    "TIMEOUT": "did not respond in time",
    "CONNECTION": "could not be reached",
    "AUTHENTICATION": "rejected the API key",
    "MODEL_NOT_FOUND": "does not offer this model for the key",
    "RATE_LIMITED": "rate-limited the request (free models are throttled)",
    "EMPTY_RESPONSE": "returned no answer text",
    "BAD_REQUEST": "rejected the request",
    "PROVIDER_ERROR": "returned an error",
}
# Transient failures worth one more try before falling back (nothing has been streamed yet).
_RETRY_KINDS = {"RATE_LIMITED", "EMPTY_RESPONSE", "PROVIDER_ERROR"}
RETRY_DELAY_SECONDS = 1.5


def describe_failure(label: str, kind: str) -> str:
    return f"{label} {_KIND_TEXT.get(kind, 'returned an error')}"


def heuristic_answer(query: str, result: RetrievalResult, reason: Optional[str] = None) -> str:
    """Grounded answer without an LLM: what the graph says about the query, with citations."""
    if not result.entities and not result.chunks:
        return ("The trained knowledge graph has nothing that matches this question yet. "
                "Upload and train a document that covers it, then ask again.")
    lines: List[str] = []
    seeds = [e for e in result.entities if e.get("match") in ("exact", "semantic")][:4]
    if seeds:
        lines.append("**Most relevant entities**")
        for e in seeds:
            desc = re.split(r"(?<=[.!?])\s", e["description"].strip(), maxsplit=1)[0][:200]
            lines.append(f"- **{e['name']}** ({e['type'].replace('_', ' ').lower()}): {desc}")
    if result.relations:
        lines.append("")
        lines.append("**How they connect**")
        for r in result.relations[:5]:
            lines.append(f"- {r['src']} -> {r['keywords'].split(',')[0].strip()} -> {r['tgt']}")
    if result.chunks:
        lines.append("")
        lines.append("**Evidence**")
        for i, c in enumerate(result.chunks[:3], 1):
            sentence = re.split(r"(?<=[.!?])\s", c["text"].strip(), maxsplit=1)[0][:220]
            lines.append(f"- {sentence} [{i}]")
    lines.append("")
    lines.append(f"_Offline engine answer from the retrieved graph context: {reason or 'no AI model is active'}._")
    return "\n".join(lines)


async def ask_stream(query: str, mode: str = "mix", index: Optional[RagIndex] = None) -> AsyncIterator[Dict[str, Any]]:
    from app.llm import runtime as llm_runtime
    from app.llm.runtime import LLMCallError, ReasoningProgress, resolve_runtime_config, stream_complete

    started = time.perf_counter()
    mode = mode if mode in MODES else "mix"
    index = index or get_index()
    runtime = await resolve_runtime_config()
    breaker = None if runtime.is_offline else llm_runtime.breaker_status(runtime)
    use_llm = not runtime.is_offline and breaker is None
    if runtime.is_offline:
        fallback_reason: Optional[str] = "no AI model is active (Settings > AI Models)"
    elif breaker:
        fallback_reason = (f"{describe_failure(runtime.label, breaker[0])} on a recent call, so it is skipped "
                           f"for another {int(breaker[1])} s")
    else:
        fallback_reason = None
    yield {"type": "start", "query": query, "mode": mode,
           "model": runtime.label if use_llm else HEURISTIC_MODEL,
           "index_version": index.version, "embedding_model": index.embedding_model}

    result = await asyncio.to_thread(retrieve, query, mode, 5, 10, 12, 0.0, index)
    yield {"type": "keywords", "low_level": result.low_level_keywords,
           "high_level": result.high_level_keywords[:6], "retrieval_ms": result.latency_ms}
    yield {"type": "entities", "items": [
        {k: e.get(k) for k in ("id", "name", "type", "score", "match", "degree")} for e in result.entities]}
    yield {"type": "relations", "items": [
        {k: r.get(k) for k in ("id", "src_id", "tgt_id", "src", "tgt", "keywords", "score", "via", "from_entity_id")}
        for r in result.relations]}
    yield {"type": "subgraph", **build_subgraph(result, index)}
    names = {e["id"]: e["name"] for e in result.entities}
    yield {"type": "chunks", "items": [
        {"n": i, "chunk_id": c["chunk_id"], "document_id": c["document_id"], "title": c["title"],
         "heading": c.get("heading"), "score": c["relevance_score"], "retrieval": c["retrieval"],
         "entity_ids": c.get("entity_ids", []),
         "excerpt": _excerpt(c["text"], next((names[e] for e in c.get("entity_ids", []) if e in names), ""), 320)}
        for i, c in enumerate(result.chunks, 1)]}

    citations = [{"n": i, "document_id": c["document_id"], "title": c["title"], "chunk_id": c["chunk_id"]}
                 for i, c in enumerate(result.chunks, 1)]
    model_used = HEURISTIC_MODEL
    fallback = True
    yield {"type": "answer_start", "model": runtime.label if use_llm else HEURISTIC_MODEL}
    if use_llm and (result.chunks or result.entities):
        produced = False
        messages = [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": f"Question: {query}\n\n{_context(result)}"},
        ]
        for attempt in (1, 2):
            try:
                # Reasoning models think before they answer; the budget covers both.
                async for delta in stream_complete(
                    runtime,
                    messages,
                    temperature=0.2,
                    max_tokens=ANSWER_MAX_TOKENS,
                    report_reasoning=True,
                    reasoning_effort="low",  # an interactive answer: keep thinking short
                ):
                    if isinstance(delta, ReasoningProgress):
                        yield {"type": "answer_thinking", "chars": delta.chars}
                        continue
                    produced = True
                    yield {"type": "answer_delta", "text": delta}
                if produced:
                    model_used, fallback = runtime.label, False
                break
            except LLMCallError as exc:
                logger.warning("Graph ask: LLM stream via %s failed (%s, attempt %d): %s",
                               runtime.label, exc.kind, attempt, str(exc)[:200])
                if produced:  # partial answer already shown: finish it honestly
                    yield {"type": "answer_delta", "text": "\n\n_(The model stopped responding; answer may be incomplete.)_"}
                    model_used, fallback = runtime.label, False
                    break
                if attempt == 1 and exc.kind in _RETRY_KINDS:
                    yield {"type": "answer_retry", "reason": describe_failure(runtime.label, exc.kind)}
                    await asyncio.sleep(RETRY_DELAY_SECONDS)
                    continue
                llm_runtime.record_failure(runtime, exc.kind)
                fallback_reason = describe_failure(runtime.label, exc.kind)
                break
            except Exception as exc:  # never break the stream on a provider bug
                logger.warning("Graph ask: unexpected LLM error via %s: %s", runtime.label, exc)
                fallback_reason = f"{runtime.label} failed unexpectedly"
                break
        if fallback:
            yield {"type": "answer_delta", "text": heuristic_answer(query, result, fallback_reason)}
    else:
        yield {"type": "answer_delta", "text": heuristic_answer(query, result, fallback_reason)}
    yield {"type": "answer_done", "model": model_used, "fallback": fallback,
           "fallback_reason": fallback_reason if fallback else None, "citations": citations}
    yield {"type": "done", "retrieval_ms": result.latency_ms,
           "total_ms": round((time.perf_counter() - started) * 1000, 1)}
