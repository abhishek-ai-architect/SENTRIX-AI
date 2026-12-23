"""GET /intel/ip/{ip}: location, network, reputation and what the address did in this SOC."""
from datetime import datetime, timedelta, timezone
from collections import Counter

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.core.database import get_db
from app.intel.geo import lookup
from app.models.event import SecurityEvent
from app.models.incident import Incident
from app.models.user import User

router = APIRouter(prefix="/intel", tags=["IP Intelligence"])


@router.get("/ip/{ip}")
async def ip_intel(ip: str, hours: int = Query(24, ge=1, le=24 * 30),
                   current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    since = datetime.now(timezone.utc) - timedelta(hours=hours)
    geo = lookup(ip)
    stats = (await db.execute(select(func.count(SecurityEvent.id), func.min(SecurityEvent.created_at), func.max(SecurityEvent.created_at))
                              .where(SecurityEvent.source_ip == ip, SecurityEvent.created_at >= since))).one()
    events = (await db.execute(select(SecurityEvent).where(SecurityEvent.source_ip == ip, SecurityEvent.created_at >= since)
                               .order_by(SecurityEvent.created_at.desc()).limit(200))).scalars().all()
    incidents = (await db.execute(select(Incident).where(Incident.source_ip == ip).order_by(Incident.updated_at.desc()).limit(10))).scalars().all()
    paths, agents, statuses, methods, targets, sigs = Counter(), Counter(), Counter(), Counter(), Counter(), Counter()
    requests = 0
    samples = []
    for e in events:
        p = e.payload_json or {}
        n = int(p.get("aggregated_records") or 1)
        requests += n
        sigs[e.signature_name] += n
        targets[f"{e.destination_ip}:{e.port}" if e.port else e.destination_ip] += n
        if p.get("path"):
            paths[p["path"] + (("?" + p["query"]) if p.get("query") else "")] += n
        if p.get("user_agent"):
            agents[p["user_agent"]] += n
        if p.get("status_code"):
            statuses[str(p["status_code"])] += n
        if p.get("method"):
            methods[p["method"]] += n
        if len(samples) < 5 and p.get("path"):
            samples.append({"at": e.created_at.isoformat(), "method": p.get("method"), "host": p.get("host"),
                            "path": p.get("path"), "query": p.get("query") or "", "status": p.get("status_code"),
                            "user_agent": p.get("user_agent"), "detail": p.get("detail")})
    top = lambda c, k=5: [{"value": v, "count": n} for v, n in c.most_common(k)]
    return {
        "ip": ip, "window_hours": hours, "geo": geo,
        "activity": {
            "events": stats[0] or 0, "requests": requests,
            "first_seen": stats[1].isoformat() if stats[1] else None, "last_seen": stats[2].isoformat() if stats[2] else None,
            "signatures": top(sigs), "paths": top(paths), "user_agents": top(agents, 3), "status_codes": top(statuses),
            "methods": top(methods), "targets": top(targets, 3), "samples": samples,
        },
        "incidents": [{"id": i.id, "title": i.title, "severity": i.severity, "status": i.status, "mitre_technique": i.mitre_technique,
                       "event_count": i.event_count, "created_at": i.created_at.isoformat(), "updated_at": i.updated_at.isoformat()} for i in incidents],
    }


@router.get("/ips")
async def ip_summaries(ip: list[str] = Query(..., max_length=50), current_user: User = Depends(get_current_user)):
    """Short location and verdict for several addresses at once (lists show one per row)."""
    from app.intel.geo import summary

    return {a: summary(a) for a in dict.fromkeys(ip)}
