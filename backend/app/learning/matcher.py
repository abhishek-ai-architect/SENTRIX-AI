"""Evaluate learned patterns against live telemetry, in process and in microseconds.

The matcher holds compiled copies of every ACTIVE pattern. It refreshes from Postgres when
the pattern set changes (training runs in the Celery worker, so each process polls a cheap
``count + max(updated_at)`` version), and it accumulates hit counts in memory that the
caller flushes to the database in batches.
"""
from __future__ import annotations

import logging
import re
import time
from collections import Counter, deque
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from typing import Any, Awaitable, Callable, Deque, Dict, Iterable, List, Optional, Tuple

logger = logging.getLogger("sentrix.learning")

REFRESH_SECONDS = 5.0
_MAX_THRESHOLD_KEYS = 20000
# Strength of the prior in the confidence estimate: behaves like 4 earlier verdicts.
PRIOR_WEIGHT = 4.0


def confidence(prior: float, tp: int, fp: int) -> float:
    """Bayesian-style precision estimate that starts at the prior and moves with verdicts."""
    return round((tp + prior * PRIOR_WEIGHT) / (tp + fp + PRIOR_WEIGHT), 3)


@dataclass
class Detection:
    pattern_id: str
    name: str
    kind: str
    category: str
    mitre_technique: Optional[str]
    severity: str
    event_type: str
    confidence: float
    matched: str = ""
    threat_key: Optional[str] = None

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class _Compiled:
    id: str
    kind: str
    name: str
    field: str
    regex: Optional[re.Pattern]
    literal: Optional[str]
    category: str
    mitre: Optional[str]
    severity: str
    event_type: str
    count: int
    window: int
    confidence: float
    threat_key: Optional[str] = None

    def detection(self, matched: str) -> Detection:
        return Detection(self.id, self.name, self.kind, self.category, self.mitre, self.severity,
                         self.event_type, self.confidence, matched[:120], self.threat_key)


Loader = Callable[[], Awaitable[Tuple[Any, List[Dict[str, Any]]]]]


class PatternMatcher:
    def __init__(self, loader: Optional[Loader] = None, version_probe: Optional[Callable[[], Awaitable[Any]]] = None):
        # No loader = a static matcher (tests, ad-hoc checks); the process-wide ``matcher``
        # below polls Postgres.
        self._loader = loader
        self._probe = version_probe
        self._compiled: List[_Compiled] = []
        self._watch: List[Dict[str, Any]] = []
        self.version: Any = None
        self._checked_at = 0.0
        self._hits: Counter = Counter()
        self._last_hit: Dict[str, datetime] = {}
        # (pattern id, source) -> timestamps of selected requests inside the window
        self._windows: Dict[Tuple[str, str], Deque[float]] = {}

    # ------------------------------------------------------------------ loading
    def load(self, rows: Iterable[Dict[str, Any]], version: Any = None) -> None:
        compiled: List[_Compiled] = []
        watch: List[Dict[str, Any]] = []
        seen = set()
        # Several documents can teach the same detection: match it once (best track record first).
        rows = sorted(rows, key=lambda r: -confidence(r.get("prior_confidence", 0.6),
                                                      r.get("true_positives", 0), r.get("false_positives", 0)))
        for row in rows:
            if row.get("status", "ACTIVE") != "ACTIVE":
                continue
            key = (row["kind"], row.get("match_field") or "any", row["pattern"].strip().lower(),
                   row.get("threshold_count"), row.get("threshold_window_seconds"))
            if key in seen:
                continue
            seen.add(key)
            kind = row["kind"]
            conf = confidence(row.get("prior_confidence", 0.6), row.get("true_positives", 0),
                              row.get("false_positives", 0))
            if kind == "WATCH":
                watch.append({"id": row["id"], "text": row["pattern"], "category": row["category"],
                              "mitre_technique": row.get("mitre_technique"), "confidence": conf,
                              "threat_key": row.get("threat_key")})
                continue
            regex = literal = None
            if kind == "IOC":
                literal = row["pattern"].strip().lower()
            else:
                try:
                    regex = re.compile(row["pattern"], re.IGNORECASE)
                except re.error:
                    logger.warning("Skipping pattern %s: invalid regex", row.get("id"))
                    continue
            compiled.append(_Compiled(
                id=row["id"], kind=kind, name=row["name"], field=row.get("match_field") or "any",
                regex=regex, literal=literal, category=row["category"], mitre=row.get("mitre_technique"),
                severity=row["severity"], event_type=row["event_type"],
                count=int(row.get("threshold_count") or 0), window=int(row.get("threshold_window_seconds") or 0),
                confidence=conf, threat_key=row.get("threat_key")))
        self._compiled = compiled
        self._watch = watch
        self.version = version
        alive = {c.id for c in compiled}
        self._windows = {k: v for k, v in self._windows.items() if k[0] in alive}

    async def refresh_if_stale(self, force: bool = False) -> bool:
        now = time.monotonic()
        if self._loader is None or (not force and now - self._checked_at < REFRESH_SECONDS):
            return False
        self._checked_at = now
        try:
            version = await self._probe() if self._probe else None
            if not force and version == self.version and self.version is not None:
                return False
            version, rows = await self._loader()
        except Exception as exc:  # DB unavailable: keep the last good set
            logger.debug("Pattern refresh skipped: %s", exc)
            return False
        self.load(rows, version)
        return True

    async def refresh_with(self, factory: Any) -> None:
        """Reload through a caller-owned session factory (Celery tasks run one event loop per task
        and cannot reuse the shared engine's pooled connections)."""
        version, rows = await _db_loader(factory)
        self.load(rows, version)
        self._checked_at = time.monotonic()

    @property
    def active_count(self) -> int:
        return len(self._compiled)

    def covers(self, threat_key: Optional[str]) -> bool:
        """Is any active machine-matched pattern learned for this threat?"""
        return bool(threat_key) and any(p.threat_key == threat_key for p in self._compiled)

    def threat_keys(self, include_watch: bool = False) -> set:
        keys = {p.threat_key for p in self._compiled if p.threat_key}
        if include_watch:
            keys |= {w["threat_key"] for w in self._watch if w.get("threat_key")}
        return keys

    def counts(self) -> Dict[str, int]:
        c = Counter(p.kind for p in self._compiled)
        c["WATCH"] = len(self._watch)
        return dict(c)

    # ------------------------------------------------------------------ matching
    def match(self, fields: Dict[str, str], source: Optional[str] = None,
              now: Optional[float] = None) -> List[Detection]:
        now = time.monotonic() if now is None else now
        out: List[Detection] = []
        for p in self._compiled:
            value = fields.get(p.field, "")
            if p.kind == "IOC":
                if p.literal and p.literal in fields.get("any", ""):
                    out.append(p.detection(p.literal))
                continue
            m = p.regex.search(value) if value else None
            if p.kind == "SIGNATURE":
                if m:
                    out.append(p.detection(m.group(0)))
            elif p.kind == "THRESHOLD" and source and p.count and p.window:
                if self._threshold_hit(p, source, now, selected=bool(m)):
                    out.append(p.detection(f"{p.count}+ in {p.window}s"))
        if out:
            stamp = datetime.now(timezone.utc)
            for d in out:
                self._hits[d.pattern_id] += 1
                self._last_hit[d.pattern_id] = stamp
        return out

    def _threshold_hit(self, p: _Compiled, source: str, now: float, selected: bool) -> bool:
        """Count selected requests per source; while a source is over the threshold every one of
        its requests is flagged (a hot source is suspect as a whole, e.g. the login that finally
        succeeds after a failure streak). Escalation is throttled by the caller."""
        key = (p.id, source)
        q = self._windows.get(key)
        if q is None:
            if not selected:
                return False
            if len(self._windows) > _MAX_THRESHOLD_KEYS:
                self._gc(now)
            q = self._windows[key] = deque()
        if selected:
            q.append(now)
        while q and now - q[0] > p.window:
            q.popleft()
        return len(q) >= p.count

    def _gc(self, now: float) -> None:
        horizon = max((c.window for c in self._compiled if c.window), default=60)
        self._windows = {k: q for k, q in self._windows.items() if q and now - q[-1] <= horizon}

    def watchlist(self, mitre: Optional[str] = None, category: Optional[str] = None, limit: int = 8) -> List[Dict[str, Any]]:
        """Investigation guidance learned for a technique (falls back to the tactic)."""
        base = (mitre or "").split(".")[0]
        exact = [w for w in self._watch if base and (w.get("mitre_technique") or "").split(".")[0] == base]
        items = exact or [w for w in self._watch if category and w["category"] == category]
        items.sort(key=lambda w: -w["confidence"])
        return items[:limit]

    def reset_state(self) -> None:
        """Forget threshold windows (e.g. when the console is cleared)."""
        self._windows.clear()

    def drain_hits(self) -> Tuple[Counter, Dict[str, datetime]]:
        hits, last = self._hits, self._last_hit
        self._hits, self._last_hit = Counter(), {}
        return hits, last


# ---------------------------------------------------------------------- database adapters
_COLUMNS = ("id", "kind", "name", "pattern", "match_field", "category", "mitre_technique", "severity",
            "event_type", "threshold_count", "threshold_window_seconds", "status", "prior_confidence",
            "true_positives", "false_positives")


async def _db_version(factory: Any = None) -> Any:
    from sqlalchemy import func, select

    from app.core.database import AsyncSessionLocal
    from app.models.threat_pattern import ThreatPattern

    async with (factory or AsyncSessionLocal)() as session:
        row = (await session.execute(
            select(func.count(ThreatPattern.id), func.max(ThreatPattern.updated_at)))).one()
    return (row[0], row[1].isoformat() if row[1] else None)


async def _db_loader(factory: Any = None) -> Tuple[Any, List[Dict[str, Any]]]:
    from sqlalchemy import select

    from app.core.database import AsyncSessionLocal
    from app.models.threat_pattern import ThreatPattern

    from app.models.threat import Threat

    version = await _db_version(factory)
    async with (factory or AsyncSessionLocal)() as session:
        rows = (await session.execute(
            select(*[getattr(ThreatPattern, c) for c in _COLUMNS], Threat.key)
            .outerjoin(Threat, Threat.id == ThreatPattern.threat_id)
            .where(ThreatPattern.status == "ACTIVE")
        )).all()
    return version, [{**dict(zip(_COLUMNS, r[:-1])), "threat_key": r[-1]} for r in rows]


matcher = PatternMatcher(loader=_db_loader, version_probe=_db_version)
