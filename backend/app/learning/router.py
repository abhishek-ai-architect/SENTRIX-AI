"""Learned detections API: inspect, test and curate what SENTRIX learned from its knowledge."""
from __future__ import annotations

from collections import Counter
from datetime import datetime
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.core.database import AsyncSessionLocal, get_db
from app.core.exceptions import ForbiddenException, NotFoundException, ValidationException
from app.learning.matcher import PatternMatcher, confidence, matcher
from app.learning.normalize import record_fields
from app.models.knowledge import KnowledgeDocument
from app.models.threat_pattern import (
    PATTERN_STATUS_ACTIVE,
    PATTERN_STATUS_DISABLED,
    PATTERN_STATUSES,
    ThreatPattern,
)
from app.models.user import User

router = APIRouter(prefix="/learning", tags=["Threat Pattern Learning"])

EDITOR_ROLES = {"admin", "analyst"}


class PatternOut(BaseModel):
    id: str
    document_id: Optional[str]
    document_title: Optional[str]
    kind: str
    name: str
    pattern: str
    match_field: str
    category: str
    mitre_technique: Optional[str]
    severity: str
    event_type: str
    threshold_count: Optional[int]
    threshold_window_seconds: Optional[int]
    rationale: str
    evidence: str
    learned_by: str
    status: str
    confidence: float
    prior_confidence: float
    hits: int
    true_positives: int
    false_positives: int
    last_matched_at: Optional[datetime]
    created_at: datetime
    updated_at: datetime
    enabled_note: Optional[str]


class PatternUpdate(BaseModel):
    status: str = Field(..., description="ACTIVE or DISABLED")
    note: Optional[str] = None


class PatternTestRequest(BaseModel):
    text: Optional[str] = Field(None, description="A raw log line or payload")
    path: Optional[str] = None
    query: Optional[str] = None
    user_agent: Optional[str] = None
    message: Optional[str] = None
    status: Optional[int] = None


def _out(p: ThreatPattern, title: Optional[str]) -> PatternOut:
    return PatternOut(
        id=p.id, document_id=p.document_id, document_title=title, kind=p.kind, name=p.name,
        pattern=p.pattern, match_field=p.match_field, category=p.category, mitre_technique=p.mitre_technique,
        severity=p.severity, event_type=p.event_type, threshold_count=p.threshold_count,
        threshold_window_seconds=p.threshold_window_seconds, rationale=p.rationale, evidence=p.evidence,
        learned_by=p.learned_by, status=p.status,
        confidence=confidence(p.prior_confidence, p.true_positives, p.false_positives),
        prior_confidence=p.prior_confidence, hits=p.hits, true_positives=p.true_positives,
        false_positives=p.false_positives, last_matched_at=p.last_matched_at, created_at=p.created_at,
        updated_at=p.updated_at, enabled_note=p.enabled_note)


@router.get("/patterns", response_model=List[PatternOut])
async def list_patterns(
    kind: Optional[str] = Query(None),
    status: Optional[str] = Query(None),
    document_id: Optional[str] = Query(None),
    q: Optional[str] = Query(None, max_length=200),
    limit: int = Query(500, ge=1, le=2000),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = (select(ThreatPattern, KnowledgeDocument.title)
            .outerjoin(KnowledgeDocument, KnowledgeDocument.id == ThreatPattern.document_id))
    if kind:
        stmt = stmt.where(ThreatPattern.kind == kind.upper())
    if status:
        stmt = stmt.where(ThreatPattern.status == status.upper())
    if document_id:
        stmt = stmt.where(ThreatPattern.document_id == document_id)
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(func.lower(ThreatPattern.name).like(like) | func.lower(ThreatPattern.pattern).like(like)
                          | func.lower(func.coalesce(ThreatPattern.mitre_technique, "")).like(like))
    stmt = stmt.order_by(ThreatPattern.hits.desc(), ThreatPattern.created_at.desc()).limit(limit)
    rows = (await db.execute(stmt)).all()
    return [_out(p, title) for p, title in rows]


@router.get("/summary")
async def learning_summary(current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    await matcher.refresh_if_stale()
    rows = (await db.execute(select(
        ThreatPattern.kind, ThreatPattern.status, ThreatPattern.mitre_technique, ThreatPattern.category,
        ThreatPattern.hits, ThreatPattern.true_positives, ThreatPattern.false_positives,
        ThreatPattern.document_id))).all()
    by_kind, by_status = Counter(), Counter()
    techniques: Dict[str, Dict[str, Any]] = {}
    docs = set()
    for kind, status, mitre, category, hits, tp, fp, doc_id in rows:
        by_kind[kind] += 1
        by_status[status] += 1
        docs.add(doc_id)
        t = techniques.setdefault(mitre or "n/a", {"technique": mitre, "category": category, "patterns": 0,
                                                  "kinds": Counter(), "hits": 0})
        t["patterns"] += 1
        t["kinds"][kind] += 1
        t["hits"] += hits
    verdicts = (await db.execute(select(func.sum(ThreatPattern.true_positives),
                                        func.sum(ThreatPattern.false_positives)))).one()
    return {
        "total": len(rows),
        "documents": len(docs - {None}),
        "by_kind": dict(by_kind),
        "by_status": {s: by_status.get(s, 0) for s in PATTERN_STATUSES},
        "hits": sum(r[4] for r in rows),
        "true_positives": int(verdicts[0] or 0),
        "false_positives": int(verdicts[1] or 0),
        "techniques": sorted(
            [{**t, "kinds": dict(t["kinds"])} for t in techniques.values()],
            key=lambda t: (-t["patterns"], t["technique"] or "")),
        "live_matcher": {"active": matcher.active_count, "by_kind": matcher.counts()},
    }


@router.patch("/patterns/{pattern_id}", response_model=PatternOut)
async def update_pattern(pattern_id: str, payload: PatternUpdate,
                         current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    if current_user.role not in EDITOR_ROLES:
        raise ForbiddenException("Analyst or administrator role required")
    status = payload.status.upper()
    if status not in (PATTERN_STATUS_ACTIVE, PATTERN_STATUS_DISABLED):
        raise ValidationException("status must be ACTIVE or DISABLED")
    p = await db.get(ThreatPattern, pattern_id)
    if p is None:
        raise NotFoundException("Pattern not found")
    p.status = status
    p.enabled_note = (payload.note or f"Set to {status.lower()} by {current_user.username}")[:1000]
    p.updated_at = datetime.now(p.created_at.tzinfo)
    await db.commit()
    await matcher.refresh_if_stale(force=True)
    title = (await db.get(KnowledgeDocument, p.document_id)).title if p.document_id else None
    return _out(p, title)


@router.post("/test")
async def test_patterns(payload: PatternTestRequest, current_user: User = Depends(get_current_user),
                        db: AsyncSession = Depends(get_db)):
    """Run every active pattern over a log line or request without counting hits."""
    if not (payload.text or payload.path or payload.query or payload.user_agent or payload.message):
        raise ValidationException("Provide a log line (text) or request fields")
    cols = ("id", "kind", "name", "pattern", "match_field", "category", "mitre_technique", "severity",
            "event_type", "threshold_count", "threshold_window_seconds", "status", "prior_confidence",
            "true_positives", "false_positives")
    rows = (await db.execute(select(*[getattr(ThreatPattern, c) for c in cols])
                             .where(ThreatPattern.status == PATTERN_STATUS_ACTIVE))).all()
    probe = PatternMatcher()
    probe.load([dict(zip(cols, r)) for r in rows])
    fields = record_fields({"path": payload.path or "", "query": payload.query or "",
                            "user_agent": payload.user_agent or "", "message": payload.message or "",
                            "status": payload.status or ""})
    if payload.text:
        text = record_fields({"path": payload.text})["path"]
        for key in ("path", "query", "message", "any"):
            fields[key] = f"{fields[key]} {text}".strip()
        if not payload.user_agent:
            fields["user_agent"] = text
    detections = [d.to_dict() for d in probe.match(fields)]
    return {"detections": detections, "patterns_evaluated": probe.active_count,
            "note": "Thresholds need a stream of requests from one source and are not evaluated here."}


@router.post("/relearn")
async def relearn(current_user: User = Depends(get_current_user)):
    """Administrator: re-run heuristic learning over every indexed document (keeps track records)."""
    if current_user.role != "admin":
        raise ForbiddenException("Only an administrator can relearn the pattern store")
    from app.learning.store import relearn_all

    result = await relearn_all(AsyncSessionLocal)
    await matcher.refresh_if_stale(force=True)
    return result
