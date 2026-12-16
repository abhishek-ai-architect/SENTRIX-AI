"""Live SOC data for the assistant: recent incidents, learned attacks (when they were learned, when
they occur, how often), and time series. Used twice: summarised in the prompt so the model knows
the current situation, and to fill the data blocks of an answer with real rows (the model asks for
a chart or a table, the server supplies the numbers, so they are never invented)."""
from __future__ import annotations

from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.incident import Incident
from app.models.knowledge import KnowledgeDocument
from app.models.report import Report
from app.models.threat import Emulation, Threat
from app.models.threat_pattern import ThreatPattern

SEVERITIES = ("CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO")


def now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(v: Optional[datetime]) -> Optional[str]:
    if v is None:
        return None
    return (v if v.tzinfo else v.replace(tzinfo=timezone.utc)).isoformat()


def window(since_hours: Optional[float] = None, date_from: Optional[datetime] = None,
           date_to: Optional[datetime] = None, default_hours: float = 24 * 7) -> tuple[datetime, datetime]:
    end = date_to or now()
    start = date_from or (end - timedelta(hours=since_hours or default_hours))
    return start, end


async def incidents(db: AsyncSession, *, date_from: Optional[datetime] = None, date_to: Optional[datetime] = None,
                    severity: Optional[List[str]] = None, status: Optional[List[str]] = None,
                    threat: Optional[str] = None, limit: int = 10) -> List[Dict[str, Any]]:
    conds = []
    if date_from:
        conds.append(Incident.updated_at >= date_from)
    if date_to:
        conds.append(Incident.created_at <= date_to)
    if severity:
        conds.append(Incident.severity.in_(severity))
    if status:
        conds.append(Incident.status.in_(status))
    stmt = select(Incident, Report).outerjoin(Report, and_(Report.incident_id == Incident.id, Report.source == "AUTO"))
    if threat:
        conds.append(or_(Report.threat_key == threat, Incident.title.ilike(f"%{threat.replace('_', ' ')}%")))
    if conds:
        stmt = stmt.where(and_(*conds))
    rows = (await db.execute(stmt.order_by(Incident.updated_at.desc()).limit(max(1, min(limit, 50))))).all()
    return [{
        "id": i.id, "title": i.title, "severity": i.severity, "status": i.status, "category": i.attack_category,
        "mitre": i.mitre_technique, "source_ip": i.source_ip, "target": i.destination_ip, "events": i.event_count,
        "threat": (r.threat_name if r else None), "threat_key": (r.threat_key if r else None),
        "first_seen": _iso(r.first_seen if r and r.first_seen else i.created_at),
        "last_seen": _iso(r.last_seen if r and r.last_seen else i.updated_at),
        "report_id": r.id if r else None, "approved": i.human_approved,
    } for i, r in rows]


async def learned_threats(db: AsyncSession, key: Optional[str] = None, limit: int = 12) -> List[Dict[str, Any]]:
    """Threats SENTRIX learned (or has detections for) with their timing: when learned, when the
    detections last fired, when incidents occurred and at what hour of day they cluster."""
    conds = [Threat.kind == "ATTACK"]
    if key:
        conds.append(or_(Threat.key == key, Threat.name.ilike(f"%{key}%")))
    threats = (await db.execute(select(Threat).where(and_(*conds)).order_by(Threat.created_at.desc()))).scalars().all()
    if not threats:
        return []
    ids = [t.id for t in threats]
    pats = {tid: (n, hits, last) for tid, n, hits, last in (await db.execute(
        select(ThreatPattern.threat_id, func.count(), func.coalesce(func.sum(ThreatPattern.hits), 0), func.max(ThreatPattern.last_matched_at))
        .where(and_(ThreatPattern.threat_id.in_(ids), ThreatPattern.status == "ACTIVE", ThreatPattern.kind != "WATCH"))
        .group_by(ThreatPattern.threat_id))).all()}
    approved = {tid for (tid,) in (await db.execute(
        select(Emulation.threat_id).where(and_(Emulation.threat_id.in_(ids), Emulation.status == "APPROVED")))).all()}
    docs = {d.id: d.title for d in (await db.execute(
        select(KnowledgeDocument).where(KnowledgeDocument.id.in_([t.first_document_id for t in threats if t.first_document_id])))).scalars().all()}
    reps = (await db.execute(select(Report.threat_key, Report.first_seen, Report.last_seen, Report.event_count)
                             .where(and_(Report.source == "AUTO", Report.threat_key.in_([t.key for t in threats]))))).all()
    by_key: Dict[str, List[Any]] = {}
    for r in reps:
        by_key.setdefault(r.threat_key, []).append(r)
    out = []
    for t in threats:
        n, hits, last_hit = pats.get(t.id, (0, 0, None))
        if t.source != "LEARNED" and not n:
            continue
        rs = by_key.get(t.key, [])
        firsts = sorted(r.first_seen for r in rs if r.first_seen)
        lasts = sorted(r.last_seen for r in rs if r.last_seen)
        hours = Counter(f.hour for f in firsts)
        peak_hour = hours.most_common(1)[0][0] if hours else None
        out.append({
            "key": t.key, "name": t.name, "source": t.source, "severity": t.severity, "mitre": t.mitre_technique,
            "category": t.category, "learned_at": _iso(t.created_at), "learned_from": docs.get(t.first_document_id),
            "detections": int(n), "detection_hits": int(hits), "last_detected": _iso(last_hit),
            "incidents": len(rs), "events": int(sum(r.event_count or 0 for r in rs)),
            "first_incident": _iso(firsts[0]) if firsts else None, "last_incident": _iso(lasts[-1]) if lasts else None,
            "peak_hour_utc": peak_hour, "simulatable": t.id in approved,
            "description": (t.description or "")[:240],
        })
    out.sort(key=lambda x: (x["source"] != "LEARNED", x["learned_at"] or ""), reverse=False)
    out.sort(key=lambda x: x["learned_at"] or "", reverse=True)
    return out[:limit]


async def incident_series(db: AsyncSession, start: datetime, end: datetime) -> Dict[str, Any]:
    span = (end - start).total_seconds()
    size = next((s for s in (3600, 10800, 21600, 86400) if span / s <= 48), 604800)
    rows = (await db.execute(select(Incident.created_at, Incident.severity)
                             .where(and_(Incident.created_at >= start, Incident.created_at <= end)))).all()
    buckets: Dict[int, Counter] = {}
    for created, sev in rows:
        k = int(created.timestamp()) // size * size
        buckets.setdefault(k, Counter())[sev] += 1
    first = int(start.timestamp()) // size * size
    points = []
    for k in range(first, int(end.timestamp()) + 1, size):
        c = buckets.get(k, Counter())
        points.append({"t": datetime.fromtimestamp(k, timezone.utc).isoformat(), **{s: c.get(s, 0) for s in SEVERITIES[:4]}})
    return {"bucket_seconds": size, "points": points[-60:], "total": len(rows)}


async def severity_breakdown(db: AsyncSession, start: datetime, end: datetime) -> List[Dict[str, Any]]:
    rows = (await db.execute(select(Incident.severity, func.count()).where(and_(Incident.updated_at >= start, Incident.created_at <= end))
                             .group_by(Incident.severity))).all()
    counts = dict(rows)
    return [{"label": s, "value": int(counts.get(s, 0))} for s in SEVERITIES if counts.get(s)]


async def top_sources(db: AsyncSession, start: datetime, end: datetime, limit: int = 8) -> List[Dict[str, Any]]:
    rows = (await db.execute(select(Incident.source_ip, func.count(), func.sum(Incident.event_count))
                             .where(and_(Incident.updated_at >= start, Incident.created_at <= end, Incident.source_ip.isnot(None)))
                             .group_by(Incident.source_ip).order_by(func.sum(Incident.event_count).desc()).limit(limit))).all()
    return [{"label": ip, "value": int(ev or 0), "incidents": int(n)} for ip, n, ev in rows]


async def threat_breakdown(db: AsyncSession, start: datetime, end: datetime, limit: int = 8) -> List[Dict[str, Any]]:
    rows = (await db.execute(select(func.coalesce(Report.threat_name, Report.threat_key), func.count(), func.sum(Report.event_count))
                             .where(and_(Report.source == "AUTO", func.coalesce(Report.last_seen, Report.created_at) >= start,
                                         func.coalesce(Report.first_seen, Report.created_at) <= end))
                             .group_by(func.coalesce(Report.threat_name, Report.threat_key))
                             .order_by(func.count().desc()).limit(limit))).all()
    return [{"label": name or "Unattributed", "value": int(n), "events": int(ev or 0)} for name, n, ev in rows]


async def overview(db: AsyncSession) -> Dict[str, Any]:
    """Compact situation summary for the prompt."""
    end = now()
    day = end - timedelta(hours=24)
    open_n = (await db.execute(select(func.count()).select_from(Incident)
                               .where(Incident.status.in_(["NEW", "TRIAGED", "INVESTIGATING", "CONTAINED"])))).scalar_one()
    last_day = (await db.execute(select(func.count()).select_from(Incident).where(Incident.created_at >= day))).scalar_one()
    return {
        "now_utc": end.isoformat(),
        "open_incidents": int(open_n), "incidents_last_24h": int(last_day),
        "severity_last_7d": await severity_breakdown(db, end - timedelta(days=7), end),
        "recent_incidents": await incidents(db, limit=8),
        "learned_threats": await learned_threats(db, limit=10),
    }


def overview_text(o: Dict[str, Any]) -> str:
    lines = [f"Now (UTC): {o['now_utc'][:16]}. Open incidents: {o['open_incidents']}. New in the last 24 h: {o['incidents_last_24h']}.",
             "Severity, last 7 days: " + (", ".join(f"{s['label']} {s['value']}" for s in o["severity_last_7d"]) or "none")]
    if o["recent_incidents"]:
        lines.append("Latest incidents (newest first):")
        for i in o["recent_incidents"]:
            lines.append(f"- {i['id']} {i['severity']} {i['status']}: {i['title']} | threat {i['threat'] or i['category']} "
                         f"({i['mitre'] or 'n/a'}) | {i['events']} events | first {str(i['first_seen'])[:16]} last {str(i['last_seen'])[:16]}")
    else:
        lines.append("No incidents recorded yet.")
    if o["learned_threats"]:
        lines.append("Learned attacks (newest first):")
        for t in o["learned_threats"]:
            timing = (f"{t['incidents']} incidents, first {str(t['first_incident'])[:16]}, last {str(t['last_incident'])[:16]}"
                      + (f", mostly around {t['peak_hour_utc']:02d}:00 UTC" if t['peak_hour_utc'] is not None else "")
                      if t["incidents"] else "no incidents yet")
            lines.append(f"- {t['key']} \"{t['name']}\" ({t['mitre'] or 'n/a'}, {t['severity']}) learned {str(t['learned_at'])[:16]}"
                         f"{' from ' + repr(t['learned_from']) if t['learned_from'] else ''}; {t['detections']} live detections, "
                         f"{t['detection_hits']} hits, last detected {str(t['last_detected'])[:16] if t['last_detected'] else 'never'}; {timing}"
                         f"{'; can be simulated' if t['simulatable'] else ''}")
    return "\n".join(lines)


async def evidence(db: AsyncSession, incident_id: str, limit: int = 3) -> Optional[Dict[str, Any]]:
    """The few log lines that prove an incident (lines where a learned detection matched first,
    newest first, one per distinct request), not the whole log: the report keeps the rest."""
    rep = (await db.execute(select(Report).where(and_(Report.incident_id == incident_id, Report.source == "AUTO"))
                            .limit(1))).scalars().first()
    data = (rep.data_json or {}) if rep else {}
    logs = data.get("logs") or []
    if not logs:
        return None
    seen, picked = set(), []
    ranked = sorted(enumerate(logs), key=lambda p: (not p[1].get("highlights"), -p[0]))
    for _, entry in ranked:
        sig = (entry.get("method"), entry.get("path"), entry.get("status")) if entry.get("path") else entry.get("line")
        if sig in seen or not entry.get("line"):
            continue
        seen.add(sig)
        picked.append({k: entry.get(k) for k in ("time", "line", "highlights", "status", "source_ip", "matched")})
        if len(picked) >= max(1, min(limit, 5)):
            break
    picked.sort(key=lambda e: e.get("time") or "")
    counts = data.get("counts") or {}
    return {"incident": incident_id, "report_id": rep.id, "summary": data.get("summary"),
            "lines": picked, "total": int(counts.get("events") or len(logs)),
            "detections": [d.get("name") for d in (data.get("detections") or [])[:3]]}
