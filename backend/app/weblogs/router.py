import asyncio
import json
from typing import Dict, Optional

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.auth.dependencies import get_current_user
from app.core.exceptions import ValidationException
from app.models.user import User
from app.learning.coverage import WEBLOG_REQUIREMENTS, evaluate, load_rows_default
from app.weblogs.generator import SCENARIOS
from app.weblogs.hub import MAX_RATE, hub

router = APIRouter(prefix="/weblogs", tags=["Live Web Logs"])

HEARTBEAT_SECONDS = 10.0


class WebLogControl(BaseModel):
    running: Optional[bool] = None
    rate_per_second: Optional[float] = Field(None, ge=0, le=MAX_RATE)
    scenarios: Optional[Dict[str, float]] = None


class WebLogBurst(BaseModel):
    scenario: str
    count: int = Field(20, ge=1, le=200)


@router.get("/scenarios")
async def list_scenarios(current_user: User = Depends(get_current_user)):
    """Traffic patterns with their learned status. Attacks are only available once SENTRIX has
    learned patterns that detect them (``learned``); ``operational`` ones are not attacks."""
    if await hub.matcher.refresh_if_stale(force=True):
        hub._prune_unlearned()
    rows = await load_rows_default()
    out = []
    for s in SCENARIOS.values():
        requirement = WEBLOG_REQUIREMENTS.get(s.key)
        cov = evaluate(rows, requirement) if requirement else None
        out.append({
            "key": s.key, "name": s.name, "description": s.description, "category": s.category,
            "mitre": s.mitre, "severity": s.severity, "max_rate": s.max_rate,
            "operational": requirement is None,
            "learned": hub.is_learned(s.key),
            "detectable_patterns": cov.detectable if cov else 0,
            "learned_from": cov.documents[:3] if cov else [],
        })
    return out


@router.get("/status")
async def get_status(current_user: User = Depends(get_current_user)):
    return hub.status()


@router.post("/control")
async def control(body: WebLogControl, current_user: User = Depends(get_current_user)):
    await hub.matcher.refresh_if_stale()
    try:
        return hub.configure(running=body.running, rate_per_second=body.rate_per_second, scenarios=body.scenarios)
    except ValueError as exc:
        raise ValidationException(str(exc))


@router.post("/burst")
async def burst(body: WebLogBurst, current_user: User = Depends(get_current_user)):
    await hub.matcher.refresh_if_stale()
    try:
        records = await hub.burst(body.scenario, body.count)
    except ValueError as exc:
        raise ValidationException(str(exc))
    return {"scenario": body.scenario, "records": len(records),
            "escalated": sum(1 for r in records if r.get("event_id"))}


@router.delete("", status_code=204)
async def clear(current_user: User = Depends(get_current_user)):
    hub.clear()


@router.get("/recent")
async def recent(limit: int = Query(300, ge=1, le=3000), min_level: Optional[str] = Query(None),
                 current_user: User = Depends(get_current_user)):
    return hub.recent(limit=limit, min_level=min_level)


@router.get("/stats")
async def stats(current_user: User = Depends(get_current_user)):
    return hub.stats()


@router.get("/stream")
async def stream(request: Request, backlog: int = Query(300, ge=0, le=3000),
                 current_user: User = Depends(get_current_user)):
    """NDJSON live tail: a snapshot of recent records, then each generated batch as it happens."""
    queue = hub.subscribe()

    async def events():
        try:
            yield json.dumps({"type": "snapshot", "records": hub.recent(limit=backlog), "status": hub.status()}) + "\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    message = await asyncio.wait_for(queue.get(), timeout=HEARTBEAT_SECONDS)
                except asyncio.TimeoutError:
                    message = {"type": "ping", "status": hub.status()}
                yield json.dumps(message) + "\n"
        finally:
            hub.unsubscribe(queue)

    return StreamingResponse(events(), media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
