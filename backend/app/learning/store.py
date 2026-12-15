"""Persistence for learned patterns: learn per document, record hits, apply analyst verdicts."""
from __future__ import annotations

import logging
from collections import Counter
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional, Tuple

from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.learning.extractor import PatternDraft, dedupe, extract_patterns
from app.learning.matcher import confidence
from app.learning.validation import validate_all
from app.models.threat_pattern import (
    PATTERN_STATUS_ACTIVE,
    PATTERN_STATUS_NOISY,
    ThreatPattern,
)

logger = logging.getLogger("sentrix.learning")

# Auto-suppress a pattern once analysts have rejected it this often and it is mostly wrong.
NOISY_MIN_FALSE_POSITIVES = 5
NOISY_MAX_CONFIDENCE = 0.3

VERDICT_TRUE_POSITIVE = "TRUE_POSITIVE"
VERDICT_FALSE_POSITIVE = "FALSE_POSITIVE"
VERDICTS = (VERDICT_TRUE_POSITIVE, VERDICT_FALSE_POSITIVE)


def _now() -> datetime:
    return datetime.now(timezone.utc)


async def draft_patterns(title: str, content: str, runtime=None,
                         catalog=None) -> Tuple[List[PatternDraft], Dict[str, Any]]:
    """Heuristic pass always; LLM pass when a model is active. Returns validated drafts + report."""
    drafts = extract_patterns(title, content, catalog=catalog)
    method = "heuristic"
    llm_error: Optional[str] = None
    if runtime is not None:
        from app.learning.llm import llm_patterns
        from app.llm.runtime import LLMCallError, breaker_open, record_failure

        if not breaker_open(runtime):
            try:
                drafts = dedupe(drafts + await llm_patterns(runtime, title, content, catalog))
                method = f"heuristic+llm:{runtime.label}"
            except LLMCallError as exc:
                record_failure(runtime, exc.kind)
                llm_error = exc.kind
            except Exception as exc:  # malformed output: keep the heuristic drafts
                llm_error = exc.__class__.__name__
    accepted, rejected = validate_all(drafts)
    report = {
        "method": method,
        "drafted": len(drafts),
        "accepted": len(accepted),
        "rejected": [{"name": d.name, "kind": d.kind, "reason": why} for d, why in rejected[:20]],
        "llm_error": llm_error,
    }
    return accepted, report


async def threat_ids_by_key(session: AsyncSession) -> Dict[str, str]:
    from app.models.threat import Threat

    return {k: i for k, i in (await session.execute(select(Threat.key, Threat.id))).all()}


async def replace_document_patterns(session: AsyncSession, document_id: str,
                                    drafts: Iterable[PatternDraft]) -> int:
    """Swap a document's learned patterns, keeping the track record of ones learned again."""
    threat_ids = await threat_ids_by_key(session)
    # Detections the Detection Engineer refined against a verified emulation are kept: they are
    # not re-derivable from the text, and the approved emulation relies on them.
    replaceable = (ThreatPattern.document_id == document_id) & ~ThreatPattern.learned_by.like("refine:%")
    existing = (await session.execute(select(ThreatPattern).where(replaceable))).scalars().all()
    previous = {(p.kind, p.match_field, p.pattern.strip().lower()): p for p in existing}
    await session.execute(delete(ThreatPattern).where(replaceable))
    now = _now()
    count = 0
    for d in drafts:
        old = previous.get(d.key())
        session.add(ThreatPattern(
            document_id=document_id, kind=d.kind, name=d.name[:255], pattern=d.pattern,
            match_field=d.match_field, category=d.category, mitre_technique=d.mitre_technique,
            severity=d.severity, event_type=d.event_type, threshold_count=d.threshold_count,
            threshold_window_seconds=d.threshold_window_seconds, rationale=d.rationale,
            evidence=d.evidence, learned_by=d.learned_by[:32], prior_confidence=d.prior_confidence,
            status=old.status if old else PATTERN_STATUS_ACTIVE,
            hits=old.hits if old else 0,
            true_positives=old.true_positives if old else 0,
            false_positives=old.false_positives if old else 0,
            last_matched_at=old.last_matched_at if old else None,
            enabled_note=old.enabled_note if old else None,
            created_at=old.created_at if old else now, updated_at=now,
            threat_id=threat_ids.get(d.threat_key or ""),
        ))
        count += 1
    return count


async def record_hits(session_factory: async_sessionmaker, hits: Counter,
                      last: Dict[str, datetime]) -> None:
    """Flush in-memory hit counters (does not touch updated_at, so matchers do not reload)."""
    if not hits:
        return
    async with session_factory() as session:
        for pattern_id, n in hits.items():
            await session.execute(
                update(ThreatPattern).where(ThreatPattern.id == pattern_id)
                .values(hits=ThreatPattern.hits + n, last_matched_at=last.get(pattern_id)))
        await session.commit()


async def apply_verdict(session: AsyncSession, pattern_ids: Iterable[str], verdict: str) -> List[Dict[str, Any]]:
    """Analyst feedback: move each pattern's confidence; suppress patterns that keep being wrong."""
    if verdict not in VERDICTS:
        raise ValueError(f"Unknown verdict {verdict}")
    ids = list(dict.fromkeys(pattern_ids))
    if not ids:
        return []
    rows = (await session.execute(select(ThreatPattern).where(ThreatPattern.id.in_(ids)))).scalars().all()
    changes = []
    now = _now()
    for p in rows:
        before = confidence(p.prior_confidence, p.true_positives, p.false_positives)
        if verdict == VERDICT_TRUE_POSITIVE:
            p.true_positives += 1
        else:
            p.false_positives += 1
        after = confidence(p.prior_confidence, p.true_positives, p.false_positives)
        if (p.status == PATTERN_STATUS_ACTIVE and p.false_positives >= NOISY_MIN_FALSE_POSITIVES
                and after < NOISY_MAX_CONFIDENCE):
            p.status = PATTERN_STATUS_NOISY
            p.enabled_note = f"Auto-suppressed {now:%Y-%m-%d %H:%M} UTC after {p.false_positives} false positives."
        p.updated_at = now
        changes.append({"pattern_id": p.id, "name": p.name, "before": before, "after": after, "status": p.status})
    return changes


async def revert_verdict(session: AsyncSession, pattern_ids: Iterable[str], verdict: str) -> None:
    """Undo an earlier verdict (the analyst changed their mind)."""
    ids = list(dict.fromkeys(pattern_ids))
    if not ids:
        return
    rows = (await session.execute(select(ThreatPattern).where(ThreatPattern.id.in_(ids)))).scalars().all()
    for p in rows:
        if verdict == VERDICT_TRUE_POSITIVE:
            p.true_positives = max(0, p.true_positives - 1)
        else:
            p.false_positives = max(0, p.false_positives - 1)
        p.updated_at = _now()


def pattern_ids_from_events(events: Iterable[Any]) -> List[str]:
    ids: List[str] = []
    for e in events:
        payload = getattr(e, "payload_json", None) or {}
        for det in payload.get("learned_detections") or []:
            if isinstance(det, dict) and det.get("pattern_id"):
                ids.append(det["pattern_id"])
    return list(dict.fromkeys(ids))


async def backfill_patterns(session_factory: async_sessionmaker, only_missing: bool = True) -> Dict[str, int]:
    """Learn patterns for INDEXED documents (heuristic). ``only_missing`` skips documents that
    already have patterns (used at boot for documents trained before pattern learning existed)."""
    from app.models.knowledge import DOC_STATUS_INDEXED, KnowledgeDocument
    from app.threats.catalog import refresh as refresh_catalog

    async with session_factory() as session:
        catalog = await refresh_catalog(session)
        learned_docs = set((await session.execute(
            select(ThreatPattern.document_id).where(ThreatPattern.document_id.is_not(None)).distinct()
        )).scalars().all())
        docs = (await session.execute(
            select(KnowledgeDocument.id, KnowledgeDocument.title, KnowledgeDocument.content)
            .where(KnowledgeDocument.status == DOC_STATUS_INDEXED)
        )).all()
    out: Dict[str, int] = {}
    for doc_id, title, content in docs:
        if only_missing and doc_id in learned_docs:
            continue
        drafts, _ = await draft_patterns(title, content, None, catalog)
        async with session_factory() as session:
            doc = await session.get(KnowledgeDocument, doc_id)
            if doc is None:
                continue
            doc.pattern_count = await replace_document_patterns(session, doc_id, drafts)
            await session.commit()
            out[doc_id] = doc.pattern_count
    return out


async def link_unlinked_patterns(session: AsyncSession) -> int:
    """Link patterns learned before the threat catalogue existed to their threat, in place (no
    re-extraction, so LLM-learned patterns and analyst track records are kept). Matches on event
    type and ATT&CK base technique, else the first threat with that event type."""
    from app.models.threat import Threat

    threats = (await session.execute(select(Threat).where(Threat.status == "ACTIVE"))).scalars().all()
    rows = (await session.execute(select(ThreatPattern).where(ThreatPattern.threat_id.is_(None)))).scalars().all()
    linked = 0
    for p in rows:
        same_type = [t for t in threats if t.event_type == p.event_type and t.kind == "ATTACK"]
        base = (p.mitre_technique or "").split(".")[0]
        match = next((t for t in same_type if base and (t.mitre_technique or "").split(".")[0] == base), None) \
            or (same_type[0] if same_type else None)
        if match is not None:
            p.threat_id = match.id
            linked += 1
    return linked


async def relearn_all(session_factory: async_sessionmaker) -> Dict[str, Any]:
    learned = await backfill_patterns(session_factory, only_missing=False)
    return {"documents": len(learned), "patterns": sum(learned.values()), "per_document": learned}
