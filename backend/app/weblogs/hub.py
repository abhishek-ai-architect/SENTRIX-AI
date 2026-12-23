"""Live web-log hub: mixes baseline traffic with records from approved threat emulations,
buffers them, fans them out to console streams, computes rolling stats, and escalates
suspicious records into security events.

Attack traffic is never hardcoded: every scenario is a learned threat with an administrator-
approved WEB emulation (``app.emulation.registry``). Detection is done by SENTRIX's *learned*
patterns (``app.learning``); the emulation's ground-truth labels only score how well those
detections cover the attacks (recall, precision, missed scenarios)."""
from __future__ import annotations

import asyncio
import logging
import random
import time
from collections import Counter, deque
from datetime import datetime, timedelta, timezone
from typing import Any, Awaitable, Callable, Deque, Dict, List, Optional, Set, Tuple

from app.emulation.registry import ApprovedEmulation, EmulationRegistry, RecordPool
from app.learning.matcher import Detection, PatternMatcher
from app.learning.normalize import record_fields
from app.weblogs.generator import APP_HOST, LEVEL_RANK, WebTrafficGenerator

logger = logging.getLogger(__name__)

BUFFER_SIZE = 3000
TICK_SECONDS = 0.25
STATS_WINDOW_SECONDS = 60
ESCALATION_COOLDOWN_SECONDS = 10.0
MAX_RATE = 60.0
HIT_FLUSH_SECONDS = 5.0
# live attack mode: first attack after CAMPAIGN_FIRST_DELAY s, then one every MIN..MAX s
CAMPAIGN_FIRST_DELAY = 1.5
CAMPAIGN_MIN_GAP = 10.0
CAMPAIGN_MAX_GAP = 25.0
CAMPAIGN_MIN_BURST = 15
CAMPAIGN_MAX_BURST = 40
SEVERITY_RANK = {"INFO": 0, "LOW": 1, "MEDIUM": 2, "HIGH": 3, "CRITICAL": 4}

Escalator = Callable[[Dict[str, Any], List[Detection]], Awaitable[Optional[str]]]
HitSink = Callable[[Any, Dict[str, Any]], Awaitable[None]]


def is_attack(record: Dict[str, Any]) -> bool:
    """Ground truth: an attack record from an ATTACK threat's emulation (operational conditions
    such as an upstream outage are not suspicious)."""
    threat = record.get("threat")
    return bool(threat and threat.get("kind", "ATTACK") == "ATTACK")


class WebLogHub:
    def __init__(self, generator: Optional[WebTrafficGenerator] = None, escalator: Optional[Escalator] = None,
                 matcher: Optional[PatternMatcher] = None, hit_sink: Optional[HitSink] = None,
                 registry: Optional[EmulationRegistry] = None, pool: Optional[RecordPool] = None):
        self.generator = generator or WebTrafficGenerator()
        self.registry = registry if registry is not None else EmulationRegistry()
        self.pool = pool if pool is not None else RecordPool()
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
        self._held_back: Dict[Tuple[str, str], int] = {}
        self._task: Optional[asyncio.Task] = None
        # live attack mode: a random learned attack every few seconds, like production
        self.campaign_running = False
        self.campaign_gap: Tuple[float, float] = (CAMPAIGN_MIN_GAP, CAMPAIGN_MAX_GAP)
        self.campaign_started_at: Optional[datetime] = None
        self.campaign_launched = 0
        self.campaign_last: Optional[Dict[str, Any]] = None
        self.campaign_next_at: Optional[datetime] = None
        self._campaign_task: Optional[asyncio.Task] = None
        self._campaign_started_traffic = False
        self._campaign_rng = random.Random()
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
            "campaign": self.campaign_status(),
        }

    # ------------------------------------------------------------------ live attack mode
    def learned_attacks(self) -> List[ApprovedEmulation]:
        """Attacks the live mode can launch: approved web emulations SENTRIX has detections for."""
        return [e for k, e in self.emulations().items() if not e.operational and self.is_learned(k)]

    def campaign_status(self) -> Dict[str, Any]:
        return {
            "running": self.campaign_running,
            "started_at": self.campaign_started_at.isoformat() if self.campaign_started_at else None,
            "launched": self.campaign_launched,
            "last": self.campaign_last,
            "next_at": self.campaign_next_at.isoformat() if self.campaign_running and self.campaign_next_at else None,
            "min_gap_seconds": self.campaign_gap[0],
            "max_gap_seconds": self.campaign_gap[1],
            "attacks": len(self.learned_attacks()),
        }

    async def start_campaign(self, min_gap: Optional[float] = None, max_gap: Optional[float] = None) -> Dict[str, Any]:
        """Run like production: background traffic plus a random learned attack (random size, its own
        attacker addresses) every `min_gap`..`max_gap` seconds, the first one right away."""
        await self.refresh(force=True)
        if not self.learned_attacks():
            raise ValueError("No learned attack to simulate yet: train a knowledge document about an attack and approve its emulation")
        lo = max(3.0, float(min_gap if min_gap is not None else self.campaign_gap[0]))
        hi = max(lo, float(max_gap if max_gap is not None else self.campaign_gap[1]))
        self.campaign_gap = (lo, hi)
        if not self.campaign_running:
            self.campaign_running = True
            self.campaign_started_at = datetime.now(timezone.utc)
            self.campaign_launched = 0
            self.campaign_last = None
            if not self.running:
                self._campaign_started_traffic = True
                self.configure(running=True)
            self._campaign_task = asyncio.create_task(self._campaign_loop(), name="weblog-campaign")
        return self.campaign_status()

    async def stop_campaign(self) -> Dict[str, Any]:
        self.campaign_running = False
        self.campaign_next_at = None
        task, self._campaign_task = self._campaign_task, None
        if task and not task.done():
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):
                pass
        if self._campaign_started_traffic:
            self._campaign_started_traffic = False
            self.configure(running=False)
        return self.campaign_status()

    async def _campaign_loop(self) -> None:
        delay = CAMPAIGN_FIRST_DELAY
        self.campaign_next_at = datetime.now(timezone.utc) + timedelta(seconds=delay)
        while self.campaign_running:
            await asyncio.sleep(delay)
            if not self.campaign_running:
                break
            launched = None
            try:
                await self.refresh()
                attacks = self.learned_attacks()
                if attacks:
                    emu = self._campaign_rng.choice(attacks)
                    count = self._campaign_rng.randint(CAMPAIGN_MIN_BURST, CAMPAIGN_MAX_BURST)
                    records = await self.burst(emu.key, count)
                    self.campaign_launched += 1
                    ips = sorted({r.get("client_ip") for r in records if r.get("client_ip")})
                    launched = self.campaign_last = {"key": emu.key, "name": emu.name, "records": len(records),
                                                     "source_ips": ips[:5], "at": datetime.now(timezone.utc).isoformat()}
            except Exception as exc:  # one failed attack must not end the mode
                logger.warning("Live attack mode: launch failed: %s", exc)
            delay = self._campaign_rng.uniform(*self.campaign_gap)
            self.campaign_next_at = datetime.now(timezone.utc) + timedelta(seconds=delay)
            if launched:
                self._publish({"type": "campaign", "attack": launched, "campaign": self.campaign_status()})

    def configure(self, running: Optional[bool] = None, rate_per_second: Optional[float] = None,
                  scenarios: Optional[Dict[str, float]] = None) -> Dict[str, Any]:
        if rate_per_second is not None:
            self.rate_per_second = max(0.0, min(MAX_RATE, float(rate_per_second)))
        if scenarios is not None:
            for key, intensity in scenarios.items():
                if float(intensity) > 0:
                    self._require(key)
            for key, intensity in scenarios.items():
                self.scenarios[key] = max(0.0, min(1.0, float(intensity)))
        if running is not None and running != self.running:
            self.running = running
            if running:
                self.started_at = datetime.now(timezone.utc)
                self._ensure_task()
        return self.status()

    def emulations(self) -> Dict[str, ApprovedEmulation]:
        return self.registry.surface("WEB")

    def is_learned(self, key: str) -> bool:
        """A scenario runs only with an approved WEB emulation, and an attack only once SENTRIX
        has active detections for it (operational conditions need no detection)."""
        emu = self.emulations().get(key)
        return emu is not None and (emu.operational or self.matcher.covers(key))

    def _require(self, key: str) -> ApprovedEmulation:
        emu = self.emulations().get(key)
        if emu is None:
            raise ValueError(f"No approved emulation for {key}: train a knowledge document about it and approve "
                             "its emulation in Knowledge > Detections > Threats")
        if not self.is_learned(key):
            raise ValueError(f"{emu.threat['name']} has not been learned yet: train a knowledge document about it "
                             "first, so SENTRIX can detect it")
        return emu

    def _prune_unlearned(self) -> None:
        """Switch off scenarios whose knowledge was deleted or whose emulation was retired."""
        for key, intensity in list(self.scenarios.items()):
            if intensity > 0 and not self.is_learned(key):
                self.scenarios[key] = 0.0
                logger.info("Scenario %s switched off: no approved emulation or learned detection any more", key)
        self.pool.drop_except(e.id for e in self.emulations().values())

    async def refresh(self, force: bool = False) -> None:
        changed = await self.matcher.refresh_if_stale(force=force)
        changed = await self.registry.refresh_if_stale(force=force) or changed
        if changed:
            self._prune_unlearned()

    def _ensure_task(self) -> None:
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._loop(), name="weblog-generator")

    async def shutdown(self) -> None:
        await self.stop_campaign()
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
                records = self.generator.tick(TICK_SECONDS, self.rate_per_second)
                emulations = self.emulations()
                for key, intensity in self.scenarios.items():
                    emu = emulations.get(key)
                    if emu is not None and intensity > 0:
                        records.extend(self.pool.take(emu, self.generator.count(
                            emu.rate_per_second * min(1.0, intensity), TICK_SECONDS)))
                self.generator.rng.shuffle(records)
                if records:
                    await self.ingest(records)
            except Exception as exc:  # keep the stream alive
                logger.warning("Web log generator tick failed: %s", exc)
            next_tick += TICK_SECONDS
            await asyncio.sleep(max(0.0, next_tick - time.monotonic()))

    async def burst(self, scenario: str, count: int) -> List[Dict[str, Any]]:
        emu = self._require(scenario)
        try:
            records = await self.pool.take_now(emu, count)
        except RuntimeError as exc:
            raise ValueError(f"{emu.name} could not run: {exc}")
        await self.ingest(records)
        return records

    async def ingest(self, records: List[Dict[str, Any]]) -> None:
        await self.refresh()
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
        # Group the flagged records by (event type, client): the event stands for all of them, plus
        # records held back by the cooldown, so a single 20-record burst reaches the incident
        # threshold instead of counting as one detection (the first simulated attack used to open no
        # incident, and therefore send no alert email, until a second burst added more events).
        groups: Dict[Tuple[str, str], List[Dict[str, Any]]] = {}
        for r in records:
            dets = r.get("detections")
            if not dets:
                continue
            top = max(dets, key=lambda d: (SEVERITY_RANK.get(d["severity"], 0), d["confidence"]))
            groups.setdefault((top["event_type"], r["client_ip"]), []).append(r)
        for key, rs in groups.items():
            if now - self._last_escalation.get(key, -1e9) < ESCALATION_COOLDOWN_SECONDS:
                self._held_back[key] = self._held_back.get(key, 0) + len(rs)
                continue
            self._last_escalation[key] = now
            r = rs[0]
            weight = len(rs) + self._held_back.pop(key, 0)
            try:
                event_id = await self.escalator({**r, "aggregated_records": weight},
                                                [Detection(**d) for d in r["detections"]])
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
        return items[-limit:] if limit > 0 else []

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
            # flagged log lines this one event stands for (correlation counts them all)
            "aggregated_records": max(1, int(record.get("aggregated_records") or 1)),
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

    from app.emulation.registry import pool, registry

    return WebLogHub(escalator=escalate_to_security_event, matcher=matcher, hit_sink=flush_pattern_hits,
                     registry=registry, pool=pool)


hub = _default_hub()
