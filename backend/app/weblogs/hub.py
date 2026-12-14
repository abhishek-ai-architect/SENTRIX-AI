"""Live web-log hub: runs the synthetic traffic generator, buffers records, fans them out to
console streams, computes rolling stats, and escalates suspicious records into security events.

Detection is done by SENTRIX's *learned* patterns (``app.learning``), not by the simulator: the
simulator's own threat labels are only used as ground truth to score how well the learned
detections cover the attacks (recall, precision, missed scenarios)."""
from __future__ import annotations

import asyncio
import logging
import time
from collections import Counter, deque
from datetime import datetime, timezone
from typing import Any, Awaitable, Callable, Deque, Dict, List, Optional, Set, Tuple

from app.learning.coverage import WEBLOG_REQUIREMENTS
from app.learning.matcher import Detection, PatternMatcher
from app.learning.normalize import record_fields
from app.weblogs.generator import APP_HOST, LEVEL_RANK, SCENARIOS, WebTrafficGenerator

logger = logging.getLogger(__name__)

BUFFER_SIZE = 3000
TICK_SECONDS = 0.25
STATS_WINDOW_SECONDS = 60
ESCALATION_COOLDOWN_SECONDS = 10.0
MAX_RATE = 60.0
HIT_FLUSH_SECONDS = 5.0
SEVERITY_RANK = {"INFO": 0, "LOW": 1, "MEDIUM": 2, "HIGH": 3, "CRITICAL": 4}

# Simulator scenarios that are attacks (ground truth for coverage). ERROR_STORM is an
# operational outage: customers hitting 5xx are not suspicious.
SECURITY_SCENARIOS = frozenset({"CREDENTIAL_STUFFING", "WEB_SCANNER", "SQLI_PROBE", "XSS_PROBE",
                                "PATH_TRAVERSAL", "BOT_SCRAPING"})

Escalator = Callable[[Dict[str, Any], List[Detection]], Awaitable[Optional[str]]]
HitSink = Callable[[Any, Dict[str, Any]], Awaitable[None]]


def is_attack(record: Dict[str, Any]) -> bool:
    threat = record.get("threat")
    return bool(threat and threat.get("scenario") in SECURITY_SCENARIOS)


class WebLogHub:
    def __init__(self, generator: Optional[WebTrafficGenerator] = None, escalator: Optional[Escalator] = None,
                 matcher: Optional[PatternMatcher] = None, hit_sink: Optional[HitSink] = None):
        self.generator = generator or WebTrafficGenerator()
        self.escalator = escalator
        self.matcher = matcher if matcher is not None else PatternMatcher()
        self.hit_sink = hit_sink
        self._last_flush = time.monotonic()
        self.buffer: Deque[Dict[str, Any]] = deque(maxlen=BUFFER_SIZE)
        self.subscribers: Set[asyncio.Queue] = set()
        self.running = False
        self.rate_per_second = 6.0
        self.scenarios: Dict[str, float] = {}
        self.started_at: Optional[datetime] = None
        self.totals: Counter = Counter()
        self.escalated_events = 0
        self._last_escalation: Dict[Tuple[str, str], float] = {}
        self._task: Optional[asyncio.Task] = None
        # (monotonic second, record) for the stats window
        self._window: Deque[Tuple[float, Dict[str, Any]]] = deque()

    # ------------------------------------------------------------------ control
    def status(self) -> Dict[str, Any]:
        return {
            "running": self.running,
            "rate_per_second": self.rate_per_second,
            "scenarios": {k: v for k, v in self.scenarios.items() if v > 0},
            "host": APP_HOST,
            "buffered": len(self.buffer),
            "started_at": self.started_at.isoformat() if self.started_at else None,
            "total_records": sum(self.totals.values()),
            "escalated_events": self.escalated_events,
            "subscribers": len(self.subscribers),
        }

    def configure(self, running: Optional[bool] = None, rate_per_second: Optional[float] = None,
                  scenarios: Optional[Dict[str, float]] = None) -> Dict[str, Any]:
        if rate_per_second is not None:
            self.rate_per_second = max(0.0, min(MAX_RATE, float(rate_per_second)))
        if scenarios is not None:
            for key, intensity in scenarios.items():
                if key not in SCENARIOS:
                    raise ValueError(f"Unknown scenario {key}")
                if float(intensity) > 0 and not self.is_learned(key):
                    raise ValueError(f"{SCENARIOS[key].name} has not been learned yet: train a knowledge document "
                                     "about it first, so SENTRIX can detect it")
            for key, intensity in scenarios.items():
                self.scenarios[key] = max(0.0, min(1.0, float(intensity)))
        if running is not None and running != self.running:
            self.running = running
            if running:
                self.started_at = datetime.now(timezone.utc)
                self._ensure_task()
        return self.status()

    def is_learned(self, key: str) -> bool:
        """Attacks may only be simulated once SENTRIX has learned patterns that detect them;
        operational conditions (e.g. an upstream outage) are always available."""
        requirement = WEBLOG_REQUIREMENTS.get(key)
        return requirement is None or self.matcher.covers(requirement)

    def _prune_unlearned(self) -> None:
        """Switch off attacks whose knowledge was deleted or disabled."""
        for key, intensity in list(self.scenarios.items()):
            if intensity > 0 and not self.is_learned(key):
                self.scenarios[key] = 0.0
                logger.info("Scenario %s switched off: no learned detection covers it any more", key)

    def _ensure_task(self) -> None:
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._loop(), name="weblog-generator")

    async def shutdown(self) -> None:
        self.running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except (asyncio.CancelledError, Exception):
                pass

    def clear(self) -> None:
        self.buffer.clear()
        self._window.clear()
        self.totals.clear()
        self.matcher.reset_state()
        self._publish({"type": "cleared"})

    # ------------------------------------------------------------------ generation
    async def _loop(self) -> None:
        next_tick = time.monotonic()
        while self.running:
            try:
                records = self.generator.tick(TICK_SECONDS, self.rate_per_second, self.scenarios)
                if records:
                    await self.ingest(records)
            except Exception as exc:  # keep the stream alive
                logger.warning("Web log generator tick failed: %s", exc)
            next_tick += TICK_SECONDS
            await asyncio.sleep(max(0.0, next_tick - time.monotonic()))

    async def burst(self, scenario: str, count: int) -> List[Dict[str, Any]]:
        if scenario not in SCENARIOS:
            raise ValueError(f"Unknown scenario {scenario}")
        if not self.is_learned(scenario):
            raise ValueError(f"{SCENARIOS[scenario].name} has not been learned yet: train a knowledge document "
                             "about it first, so SENTRIX can detect it")
        records = [self.generator.scenario(scenario) for _ in range(count)]
        await self.ingest(records)
        return records

    async def ingest(self, records: List[Dict[str, Any]]) -> None:
        if await self.matcher.refresh_if_stale():
            self._prune_unlearned()
        now = time.monotonic()
        for r in records:
            detections = self.matcher.match(record_fields(r), source=r["client_ip"], now=now)
            if detections:
                r["detections"] = [d.to_dict() for d in detections]
            self.buffer.append(r)
            self._window.append((now, r))
            self.totals[r["level"]] += 1
        self._trim(now)
        await self._escalate(records, now)
        await self._flush_hits(now)
        self._publish({"type": "batch", "records": records})

    async def _flush_hits(self, now: float) -> None:
        if now - self._last_flush < HIT_FLUSH_SECONDS:
            return
        self._last_flush = now
        hits, last = self.matcher.drain_hits()
        if hits and self.hit_sink:
            try:
                await self.hit_sink(hits, last)
            except Exception as exc:
                logger.debug("Could not flush pattern hits: %s", exc)

    def _trim(self, now: float) -> None:
        while self._window and now - self._window[0][0] > STATS_WINDOW_SECONDS:
            self._window.popleft()

    async def _escalate(self, records: List[Dict[str, Any]], now: float) -> None:
        """One security event per (event type, client) per cooldown when learned patterns fire,
        so correlation sees the attack without one database write per log line."""
        if not self.escalator:
            return
        for r in records:
            dets = r.get("detections")
            if not dets:
                continue
            top = max(dets, key=lambda d: (SEVERITY_RANK.get(d["severity"], 0), d["confidence"]))
            key = (top["event_type"], r["client_ip"])
            if now - self._last_escalation.get(key, -1e9) < ESCALATION_COOLDOWN_SECONDS:
                continue
            self._last_escalation[key] = now
            try:
                event_id = await self.escalator(r, [Detection(**d) for d in dets])
            except Exception as exc:
                logger.warning("Web log escalation failed: %s", exc)
                continue
            if event_id:
                r["event_id"] = event_id
                self.escalated_events += 1

    # ------------------------------------------------------------------ fan-out
    def subscribe(self) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=400)
        self.subscribers.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        self.subscribers.discard(q)

    def _publish(self, message: Dict[str, Any]) -> None:
        for q in list(self.subscribers):
            try:
                q.put_nowait(message)
            except asyncio.QueueFull:  # slow console: drop the oldest batch, keep the newest
                try:
                    q.get_nowait()
                    q.put_nowait(message)
                except Exception:
                    pass

    def recent(self, limit: int = 300, min_level: Optional[str] = None) -> List[Dict[str, Any]]:
        items = list(self.buffer)
        if min_level:
            floor = LEVEL_RANK.get(min_level.upper(), 0)
            items = [r for r in items if LEVEL_RANK[r["level"]] >= floor]
        return items[-limit:]

    # ------------------------------------------------------------------ stats
    def stats(self) -> Dict[str, Any]:
        now = time.monotonic()
        self._trim(now)
        window = [r for _, r in self._window]
        status_classes = Counter(f"{r['status'] // 100}xx" for r in window)
        levels = Counter(r["level"] for r in window)
        threats = Counter(r["threat"]["scenario"] for r in window if r.get("threat"))
        # per-second series, oldest first, split by status class
        series: List[Dict[str, Any]] = []
        buckets: Dict[int, Counter] = {}
        for t, r in self._window:
            age = int(now - t)
            buckets.setdefault(age, Counter())[f"{r['status'] // 100}xx"] += 1
        for age in range(STATS_WINDOW_SECONDS - 1, -1, -1):
            c = buckets.get(age, Counter())
            series.append({"t": -age, "2xx": c["2xx"], "3xx": c["3xx"], "4xx": c["4xx"], "5xx": c["5xx"]})
        flagged = {r["client_ip"] for r in window if r.get("detections")}
        latencies = sorted(r["latency_ms"] for r in window)
        p95 = latencies[int(len(latencies) * 0.95) - 1] if latencies else 0.0
        return {
            "window_seconds": STATS_WINDOW_SECONDS,
            "requests": len(window),
            "rps": round(sum(1 for t, _ in self._window if now - t <= 10) / 10, 1),
            "status_classes": {k: status_classes.get(k, 0) for k in ("2xx", "3xx", "4xx", "5xx")},
            "levels": {k: levels.get(k, 0) for k in LEVEL_RANK},
            "threats": dict(threats),
            "unique_clients": len({r["client_ip"] for r in window}),
            "p95_latency_ms": round(p95, 1),
            "top_paths": [{"path": p, "count": n} for p, n in Counter(r["path"] for r in window).most_common(6)],
            # Flagged = a learned detection fired on this client's own requests.
            "top_clients": [
                {"client_ip": ip, "count": n, "flagged": ip in flagged}
                for ip, n in Counter(r["client_ip"] for r in window).most_common(6)
            ],
            "series": series,
            "escalated_events": self.escalated_events,
            "running": self.running,
            "detection": self._coverage(window),
        }

    def _coverage(self, window: List[Dict[str, Any]]) -> Dict[str, Any]:
        """Score the learned detections against the simulator's ground truth for the window."""
        attacks = [r for r in window if is_attack(r)]
        detected = [r for r in attacks if r.get("detections")]
        false_alarms = sum(1 for r in window if r.get("detections") and not is_attack(r))
        flagged = len(detected) + false_alarms
        # Per attacker (scenario, client): detected at all, and after how many requests.
        sources: Dict[Tuple[str, str], Dict[str, Any]] = {}
        for r in attacks:
            src = sources.setdefault((r["threat"]["scenario"], r["client_ip"]), {"seen": 0, "first": None})
            src["seen"] += 1
            if r.get("detections") and src["first"] is None:
                src["first"] = src["seen"]
        by_scenario: Dict[str, Dict[str, Any]] = {}
        for r in attacks:
            row = by_scenario.setdefault(r["threat"]["scenario"], {"total": 0, "detected": 0})
            row["total"] += 1
            row["detected"] += 1 if r.get("detections") else 0
        for (scenario, _), src in sources.items():
            row = by_scenario[scenario]
            row["sources"] = row.get("sources", 0) + 1
            row["detected_sources"] = row.get("detected_sources", 0) + (1 if src["first"] else 0)
            if src["first"]:
                row.setdefault("_ttd", []).append(src["first"])
        for scenario, row in by_scenario.items():
            # "learned" = SENTRIX has patterns for this attack (a miss is then a tuning issue,
            # e.g. a threshold not reached); otherwise it simply has not been taught yet.
            row["learned"] = self.is_learned(scenario)
            ttd = sorted(row.pop("_ttd", []))
            row["requests_to_detect"] = ttd[len(ttd) // 2] if ttd else None
        detected_sources = sum(1 for s in sources.values() if s["first"])
        fired: Counter = Counter()
        names: Dict[str, str] = {}
        for r in window:
            for d in r.get("detections") or []:
                fired[d["pattern_id"]] += 1
                names[d["pattern_id"]] = d["name"]
        return {
            "learned_patterns": self.matcher.active_count,
            "patterns_by_kind": self.matcher.counts(),
            "attack_requests": len(attacks),
            "detected_attack_requests": len(detected),
            "missed_attack_requests": len(attacks) - len(detected),
            "false_alarms": false_alarms,
            "attack_sources": len(sources),
            "detected_sources": detected_sources,
            "source_recall": round(detected_sources / len(sources), 3) if sources else None,
            "recall": round(len(detected) / len(attacks), 3) if attacks else None,
            "precision": round(len(detected) / flagged, 3) if flagged else None,
            "by_scenario": by_scenario,
            "top_patterns": [{"pattern_id": pid, "name": names[pid], "hits": n} for pid, n in fired.most_common(6)],
        }


async def escalate_to_security_event(record: Dict[str, Any], detections: List[Detection]) -> Optional[str]:
    """Default escalator: persist a SecurityEvent through the normal ingest path (detection,
    incident correlation and realtime fan-out included)."""
    from app.core.database import AsyncSessionLocal
    from app.events.schemas import SecurityEventCreate
    from app.events.service import EventService

    top = max(detections, key=lambda d: (SEVERITY_RANK.get(d.severity, 0), d.confidence))
    event_in = SecurityEventCreate(
        event_type=top.event_type,
        source_ip=record["client_ip"],
        destination_ip="10.0.3.50",
        protocol="HTTPS",
        port=443,
        severity=top.severity,
        mitre_technique_id=top.mitre_technique,
        signature_name=f"Learned detection: {top.name}"[:128],
        payload_json={
            "source": "web_access_log",
            "host": record["host"],
            "method": record["method"],
            "path": record["path"],
            "query": record["query"],
            "status_code": record["status"],
            "user_agent": record["user_agent"],
            "log_id": record["id"],
            "detail": f"{top.name} matched '{top.matched}'",
            "learned_detections": [d.to_dict() for d in detections],
        },
        is_simulated=True,
    )
    async with AsyncSessionLocal() as db:
        event, _ = await EventService.ingest_event(db, event_in)
        return event.id


async def flush_pattern_hits(hits: Any, last: Dict[str, Any]) -> None:
    from app.core.database import AsyncSessionLocal
    from app.learning.store import record_hits

    await record_hits(AsyncSessionLocal, hits, last)


def _default_hub() -> WebLogHub:
    from app.learning.matcher import matcher

    return WebLogHub(escalator=escalate_to_security_event, matcher=matcher, hit_sink=flush_pattern_hits)


hub = _default_hub()
