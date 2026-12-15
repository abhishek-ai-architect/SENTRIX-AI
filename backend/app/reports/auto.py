"""Attack reports written automatically for every incident.

``build_report_data`` turns an incident and its telemetry into the facts a SOC team needs: when it
started and ended, which sources attacked which targets, the log lines that matched (with the
matched text highlighted and the HTTP status codes), the detections that fired, the learned threat
behind them and what to do next. It is deterministic (no LLM call), so a report exists seconds
after an incident opens, even offline. ``sync_incident_reports`` keeps one report per incident up
to date as more events are correlated into it; the Celery beat runs it every few seconds.
"""
from __future__ import annotations

import logging
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Iterable, List, Optional, Tuple

from sqlalchemy import and_, or_, select

logger = logging.getLogger(__name__)

REPORT_TYPE = "ATTACK_REPORT"
MAX_LOGS = 60
MAX_EVENTS = 400
GENERATOR = "sentrix-report-v2"  # bump to rebuild reports written by an older generator

_DEFAULT_STEPS = {
    "containment": "Block the attacking source addresses at the edge (simulated rule) and watch for the same signature from new addresses.",
    "eradication": "Revoke sessions or credentials the attack may have touched and patch or harden the targeted endpoint.",
    "recovery": "Verify the integrity of the targeted service and keep enhanced monitoring for 48 hours.",
}


def report_id_for(incident_id: str) -> str:
    return f"auto-{incident_id}"[:36]


def _iso(value: Any) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc).isoformat()
    return str(value)


def _dt(value: Any) -> Optional[datetime]:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, str) and value:
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    return None


def log_line(event: Dict[str, Any]) -> Tuple[str, Optional[int], Optional[str], Optional[str]]:
    """(line, status code, method, path) as an analyst would read the log record."""
    p = event.get("payload_json") or {}
    method, path = p.get("method"), p.get("path")
    status = p.get("status_code") if p.get("status_code") is not None else p.get("status")
    try:
        status = int(status) if status is not None and str(status).isdigit() else None
    except (TypeError, ValueError):
        status = None
    if method and path:
        query = f"?{p['query']}" if p.get("query") else ""
        ua = f' "{p["user_agent"]}"' if p.get("user_agent") else ""
        line = f"{method} {path}{query} {status if status is not None else '-'}{ua}"
    else:
        detail = p.get("message") or p.get("detail") or p.get("event") or ""
        extras = " ".join(f"{k}={v}" for k, v in p.items()
                          if k in ("user", "session_id", "auth_method", "process", "file", "command", "bytes", "domain")
                          and v not in (None, ""))
        line = " ".join(x for x in (event.get("event_type"), event.get("signature_name"), str(detail), extras) if x)
    return line[:400], status, method, path


def highlights(line: str, needles: Iterable[str]) -> List[List[int]]:
    """Character spans of matched indicator text inside a log line (case-insensitive, merged)."""
    low = line.lower()
    spans: List[List[int]] = []
    for n in needles:
        n = (n or "").strip().lower()
        if len(n) < 2:
            continue
        start = low.find(n)
        while start != -1 and len(spans) < 12:
            spans.append([start, start + len(n)])
            start = low.find(n, start + len(n))
    spans.sort()
    merged: List[List[int]] = []
    for s in spans:
        if merged and s[0] <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], s[1])
        else:
            merged.append(list(s))
    return merged


def _bucket_size(first: Optional[datetime], last: Optional[datetime]) -> int:
    span = (last - first).total_seconds() if first and last else 0
    for size in (60, 300, 900, 3600, 21600):
        if span / size <= 48:
            return size
    return 86400


def build_report_data(incident: Dict[str, Any], events: List[Dict[str, Any]],
                      threat: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    events = sorted(events, key=lambda e: _dt(e.get("timestamp")) or datetime.min.replace(tzinfo=timezone.utc))
    times = [t for t in (_dt(e.get("timestamp")) for e in events) if t]
    first = times[0] if times else _dt(incident.get("created_at"))
    last = times[-1] if times else _dt(incident.get("updated_at")) or first

    sources: Dict[str, Dict[str, Any]] = {}
    targets: Counter = Counter()
    statuses: Counter = Counter()
    det_stats: Dict[str, Dict[str, Any]] = {}
    threat_votes: Counter = Counter()
    logs: List[Dict[str, Any]] = []
    for e in events:
        ts = _dt(e.get("timestamp"))
        line, status, method, path = log_line(e)
        dets = [d for d in ((e.get("payload_json") or {}).get("learned_detections") or []) if isinstance(d, dict)]
        ip = e.get("source_ip") or "unknown"
        src = sources.setdefault(ip, {"ip": ip, "events": 0, "first_seen": _iso(ts), "last_seen": _iso(ts), "status_codes": Counter()})
        src["events"] += 1
        src["last_seen"] = _iso(ts) or src["last_seen"]
        if status is not None:
            statuses[str(status)] += 1
            src["status_codes"][str(status)] += 1
        dst = e.get("destination_ip")
        if dst:
            targets[f"{dst}:{e.get('port')}" if e.get("port") else dst] += 1
        for d in dets:
            name = str(d.get("name") or "detection")[:120]
            st = det_stats.setdefault(name, {"name": name, "kind": d.get("kind"), "threat_key": d.get("threat_key"),
                                             "hits": 0, "confidence": 0.0, "matched": d.get("matched") or ""})
            st["hits"] += 1
            st["confidence"] = max(st["confidence"], float(d.get("confidence") or 0))
            if d.get("threat_key"):
                threat_votes[d["threat_key"]] += 1
        logs.append({
            "id": e.get("id"), "time": _iso(ts), "source_ip": ip, "destination": dst, "port": e.get("port"),
            "method": method, "path": path, "status": status, "event_type": e.get("event_type"),
            "severity": e.get("severity"), "line": line,
            "matched": sorted({str(d.get("name"))[:80] for d in dets})[:4],
            "highlights": highlights(line, [d.get("matched") for d in dets]),
        })

    size = _bucket_size(first, last)
    buckets: Counter = Counter()
    for t in times:
        buckets[int(t.timestamp()) // size * size] += 1
    # Zero-filled, evenly spaced buckets so the chart shows quiet gaps honestly (at most ~50 buckets, plus a
    # safety cap for very long incidents that fall back to daily buckets).
    timeline = []
    if buckets:
        start, end = min(buckets), max(buckets)
        keys = range(start, end + size, size) if (end - start) // size <= 400 else sorted(buckets)
        timeline = [{"t": datetime.fromtimestamp(k, timezone.utc).isoformat(), "count": buckets.get(k, 0)} for k in keys]
    peak = max(timeline, key=lambda b: b["count"]) if timeline else None

    threat_key = (threat or {}).get("key") or (threat_votes.most_common(1)[0][0] if threat_votes else None)
    threat_name = (threat or {}).get("name") or incident.get("attack_category")
    duration = int((last - first).total_seconds()) if first and last else 0
    source_list = sorted(sources.values(), key=lambda s: -s["events"])
    for s in source_list:
        s["status_codes"] = dict(s["status_codes"].most_common(6))
    errors = sum(v for k, v in statuses.items() if k.startswith(("4", "5")))
    n = len(events) or int(incident.get("event_count") or 0)

    peak_note = f" Peak: {peak['count']} events around {peak['t'][11:16]} UTC." if peak and len(timeline) > 1 else ""
    summary = (
        f"{incident.get('severity')} {threat_name or 'attack'} activity "
        f"{'from ' + source_list[0]['ip'] if len(source_list) == 1 else f'from {len(source_list)} sources'}"
        f"{' against ' + targets.most_common(1)[0][0] if targets else ''}: {n} event{'s' if n != 1 else ''}"
        f"{f' over {_human(duration)}' if duration else ''}"
        f"{f', {errors} answered with 4xx/5xx' if errors else ''}."
        f"{peak_note}"
        f" {len(det_stats)} learned detection{'s' if len(det_stats) != 1 else ''} fired."
        f" Status: {incident.get('status')}{' (analyst approved the response)' if incident.get('human_approved') else ', response awaiting analyst approval'}."
    )

    recs = incident.get("response_recommendations") or {}
    steps: List[Dict[str, Any]] = []
    for phase in ("containment_steps", "eradication_steps", "recovery_steps"):
        for s in (recs.get(phase) or [])[:4]:
            if isinstance(s, dict):
                steps.append({"phase": phase.split("_")[0], "action": s.get("action"), "target": s.get("target"),
                              "description": s.get("description"), "risk": s.get("risk_level")})
    if not steps:
        steps = [{"phase": k, "action": None, "target": None, "description": v, "risk": None} for k, v in _DEFAULT_STEPS.items()]

    return {
        "generator": GENERATOR,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "summary": summary,
        "incident": {k: _iso(incident.get(k)) if k in ("created_at", "updated_at") else incident.get(k)
                     for k in ("id", "title", "severity", "status", "attack_category", "mitre_technique", "source_ip",
                               "destination_ip", "event_count", "human_approved", "analyst_verdict", "triage_summary",
                               "created_at", "updated_at")},
        "threat": {"key": threat_key, "name": threat_name, "source": (threat or {}).get("source"),
                   "learned_at": _iso((threat or {}).get("created_at")),
                   "description": ((threat or {}).get("description") or "")[:400]},
        "window": {"first_seen": _iso(first), "last_seen": _iso(last), "duration_seconds": duration, "bucket_seconds": size},
        "counts": {"events": n, "sources": len(source_list), "targets": len(targets), "detections": len(det_stats),
                   "errors": errors},
        "sources": source_list[:20],
        "targets": [{"target": t, "events": c} for t, c in targets.most_common(10)],
        "status_codes": dict(statuses.most_common(10)),
        "timeline": timeline,
        "detections": sorted(det_stats.values(), key=lambda d: -d["hits"])[:12],
        "logs": logs[-MAX_LOGS:],
        "recommendations": steps,
    }


def _human(seconds: int) -> str:
    if seconds < 90:
        return f"{seconds}s"
    if seconds < 5400:
        return f"{round(seconds / 60)} min"
    if seconds < 172800:
        return f"{seconds / 3600:.1f} h"
    return f"{round(seconds / 86400)} days"


def render_markdown(title: str, report_id: str, data: Dict[str, Any]) -> str:
    inc, win, c, thr = data["incident"], data["window"], data["counts"], data["threat"]
    out = [f"# {title}", "",
           f"**Report ID**: `{report_id}` · **Generated**: {data['generated_at'][:19].replace('T', ' ')} UTC · "
           f"**Environment**: SENTRIX AI simulated SOC", "", "## Summary", "", data["summary"], "",
           "| Attribute | Value |", "|---|---|",
           f"| Incident | `{inc['id']}` |", f"| Severity | **{inc['severity']}** |", f"| Status | {inc['status']} |",
           f"| Threat | {thr.get('name') or 'n/a'}{' (`' + thr['key'] + '`)' if thr.get('key') else ''} |",
           f"| MITRE ATT&CK | {inc.get('mitre_technique') or 'n/a'} |",
           f"| First seen | {win.get('first_seen') or 'n/a'} |", f"| Last seen | {win.get('last_seen') or 'n/a'} |",
           f"| Events | {c['events']} from {c['sources']} source(s) |", ""]
    if data["sources"]:
        out += ["## Attacking sources", "", "| Source IP | Events | First seen | Last seen | Status codes |", "|---|---|---|---|---|"]
        out += [f"| `{s['ip']}` | {s['events']} | {s['first_seen']} | {s['last_seen']} | "
                f"{', '.join(f'{k}×{v}' for k, v in s['status_codes'].items()) or '-'} |" for s in data["sources"]]
        out.append("")
    if data["detections"]:
        out += ["## Detections that fired", "", "| Detection | Kind | Hits | Confidence |", "|---|---|---|---|"]
        out += [f"| {d['name']} | {d.get('kind') or '-'} | {d['hits']} | {round(d['confidence'] * 100)}% |" for d in data["detections"]]
        out.append("")
    if data["logs"]:
        out += ["## Highlighted log lines", "", "| Time (UTC) | Source | Status | Log line | Matched |", "|---|---|---|---|---|"]
        for l in data["logs"][-25:]:
            line = l["line"].replace("|", "\\|")
            out.append(f"| {(l['time'] or '')[:19].replace('T', ' ')} | `{l['source_ip']}` | {l['status'] or '-'} | "
                       f"`{line}` | {', '.join(l['matched']) or '-'} |")
        out.append("")
    out += ["## Recommended response (requires analyst approval)", ""]
    out += [f"- **{s['phase'].title()}**: {s.get('description') or s.get('action')}"
            f"{' (`' + str(s['target']) + '`)' if s.get('target') else ''}" for s in data["recommendations"]]
    out += ["", "*All response actions are simulated mitigation plans that need human authorization.*"]
    return "\n".join(out)


# ------------------------------------------------------------------------------ persistence
def _event_dict(e: Any) -> Dict[str, Any]:
    return {"id": e.id, "timestamp": e.timestamp, "event_type": e.event_type, "source_ip": e.source_ip,
            "destination_ip": e.destination_ip, "port": e.port, "protocol": e.protocol, "severity": e.severity,
            "signature_name": e.signature_name, "payload_json": e.payload_json or {}}


def _incident_dict(i: Any) -> Dict[str, Any]:
    return {k: getattr(i, k) for k in ("id", "title", "severity", "status", "attack_category", "mitre_technique",
                                       "source_ip", "destination_ip", "event_count", "human_approved", "analyst_verdict",
                                       "triage_summary", "response_recommendations", "created_at", "updated_at")}


async def build_for_incident(db, incident) -> Tuple[Dict[str, Any], Optional[Any]]:
    """Gather the incident's events (linked ones plus the same source's matching events just before
    it opened, which crossed the threshold) and the learned threat, then build the report data."""
    from app.models.event import SecurityEvent
    from app.models.incident import IncidentEvent
    from app.models.threat import Threat

    linked = list((await db.execute(
        select(SecurityEvent).join(IncidentEvent, IncidentEvent.event_id == SecurityEvent.id)
        .where(IncidentEvent.incident_id == incident.id).order_by(SecurityEvent.timestamp.desc()).limit(MAX_EVENTS)
    )).scalars().all())
    seen = {e.id for e in linked}
    types = {e.event_type for e in linked}
    if incident.source_ip and types:
        start = (incident.created_at or datetime.now(timezone.utc)) - timedelta(minutes=15)
        end = (incident.updated_at or datetime.now(timezone.utc)) + timedelta(minutes=1)
        extra = (await db.execute(
            select(SecurityEvent).where(and_(SecurityEvent.source_ip == incident.source_ip,
                                             SecurityEvent.event_type.in_(types),
                                             SecurityEvent.timestamp >= start, SecurityEvent.timestamp <= end))
            .order_by(SecurityEvent.timestamp.desc()).limit(MAX_EVENTS)
        )).scalars().all()
        linked += [e for e in extra if e.id not in seen]
    events = [_event_dict(e) for e in linked]

    votes: Counter = Counter(d.get("threat_key") for e in events
                             for d in (e["payload_json"].get("learned_detections") or []) if isinstance(d, dict) and d.get("threat_key"))
    threat = None
    if votes:
        threat = (await db.execute(select(Threat).where(Threat.key == votes.most_common(1)[0][0]))).scalar_one_or_none()
    if threat is None and incident.title:
        name = incident.title.split(" from ")[0]
        threat = (await db.execute(select(Threat).where(Threat.name == name))).scalars().first()
    tdict = None
    if threat is not None:
        tdict = {"key": threat.key, "name": threat.name, "source": threat.source, "created_at": threat.created_at,
                 "description": threat.description}
    return build_report_data(_incident_dict(incident), events, tdict), threat


async def upsert_incident_report(db, incident) -> Any:
    from app.models.report import Report

    data, _ = await build_for_incident(db, incident)
    rid = report_id_for(incident.id)
    thr = data["threat"]
    title = f"Attack report: {thr.get('name') or incident.attack_category} from {incident.source_ip or 'multiple sources'}"[:255]
    now = datetime.now(timezone.utc)
    report = await db.get(Report, rid)
    fields = dict(
        title=title, report_type=REPORT_TYPE, incident_id=incident.id, source="AUTO",
        markdown_content=render_markdown(title, rid, data), severity=incident.severity, status=incident.status,
        threat_key=thr.get("key"), threat_name=thr.get("name"), source_ips=[s["ip"] for s in data["sources"]][:20],
        event_count=data["counts"]["events"], first_seen=_dt(data["window"]["first_seen"]),
        last_seen=_dt(data["window"]["last_seen"]), data_json=data, updated_at=now,
        metadata_json={"severity": incident.severity, "event_count": data["counts"]["events"],
                       "human_approved": incident.human_approved, "generator": GENERATOR,
                       "incident_updated_at": _iso(incident.updated_at)},
    )
    if report is None:
        report = Report(id=rid, created_at=now, created_by_id=None, **fields)
        db.add(report)
    else:
        for k, v in fields.items():
            setattr(report, k, v)
    return report


async def sync_incident_reports(session_factory, limit: int = 25) -> int:
    """Write reports for new incidents and refresh the ones whose incident changed since."""
    from app.models.incident import Incident
    from app.models.report import Report

    async with session_factory() as db:
        rows = (await db.execute(
            select(Incident).outerjoin(Report, and_(Report.incident_id == Incident.id, Report.source == "AUTO"))
            .where(or_(Report.id.is_(None), Report.updated_at.is_(None), Report.updated_at < Incident.updated_at,
                       Report.data_json["generator"].astext.is_distinct_from(GENERATOR)))
            .order_by(Incident.updated_at.desc()).limit(limit)
        )).scalars().all()
        done = 0
        for incident in rows:
            try:
                await upsert_incident_report(db, incident)
                await db.commit()
                done += 1
            except Exception as exc:  # one bad incident must not block the rest
                await db.rollback()
                logger.warning("Could not write the attack report for %s: %s", incident.id, exc)
        return done
