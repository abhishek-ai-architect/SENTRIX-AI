"""Event-level attack simulator for the /simulator page.

Scenarios are not hardcoded: each is a learned threat with an administrator-approved EVENT
emulation (``app.emulation.registry``), whose sandboxed code generates the events. Only threats
SENTRIX has learned (``app.learning.coverage``) may be run. The Auto Feeder state lives in Redis
so the API (which toggles it) and the Celery worker (which generates the events) share it;
without Redis it falls back to process memory (tests, local scripts).
"""
from datetime import datetime, timezone
import logging
from typing import Any, Dict, List, Optional
import uuid

from app.events.schemas import SecurityEventCreate

logger = logging.getLogger(__name__)

_STATE_KEY = "sentrix:simulator:state"
_DEFAULT_STATE: Dict[str, Any] = {"is_running": False, "active_scenario": None,
                                  "rate_per_minute": 12, "total_events_generated": 0,
                                  "last_burst_timestamp": None}


class _StateStore:
    """Shared simulator state: a Redis hash, or process memory when Redis is unreachable."""

    def __init__(self) -> None:
        self._client = None
        self._memory: Dict[str, Any] = dict(_DEFAULT_STATE)

    def _redis(self):
        if self._client is None:
            import redis
            from app.core.config import settings
            self._client = redis.Redis.from_url(settings.REDIS_URL, decode_responses=True,
                                                socket_connect_timeout=1, socket_timeout=1)
        return self._client

    def read(self) -> Dict[str, Any]:
        try:
            raw = self._redis().hgetall(_STATE_KEY)
        except Exception:
            return dict(self._memory)
        state = dict(_DEFAULT_STATE)
        if raw:
            state["is_running"] = raw.get("is_running") == "1"
            state["active_scenario"] = raw.get("active_scenario") or None
            state["rate_per_minute"] = int(raw.get("rate_per_minute") or _DEFAULT_STATE["rate_per_minute"])
            state["total_events_generated"] = int(raw.get("total_events_generated") or 0)
            ts = raw.get("last_burst_timestamp")
            state["last_burst_timestamp"] = datetime.fromisoformat(ts) if ts else None
        return state

    def update(self, **values: Any) -> None:
        self._memory.update(values)
        mapping = {k: ("1" if v else "0") if isinstance(v, bool) else
                   (v.isoformat() if isinstance(v, datetime) else str(v))
                   for k, v in values.items() if v is not None}
        try:
            if mapping:
                self._redis().hset(_STATE_KEY, mapping=mapping)
        except Exception:
            pass

    def record_generated(self, count: int) -> None:
        now = datetime.now(timezone.utc)
        self._memory["total_events_generated"] = int(self._memory.get("total_events_generated") or 0) + count
        self._memory["last_burst_timestamp"] = now
        try:
            client = self._redis()
            client.hincrby(_STATE_KEY, "total_events_generated", count)
            client.hset(_STATE_KEY, "last_burst_timestamp", now.isoformat())
        except Exception:
            pass


class AttackSimulator:
    _state = _StateStore()

    @staticmethod
    def scenario_metadata(emulations) -> List[Dict[str, Any]]:
        """One scenario per approved EVENT emulation."""
        out = []
        for emu in emulations:
            t = emu.threat
            out.append({"key": emu.key, "name": t["name"], "category": t["category"],
                        "description": emu.description or t.get("description") or "",
                        "vector": "; ".join((t.get("procedure") or [])[:2])[:240],
                        "mitre": t.get("mitre_technique"), "severity": t["severity"], "event_type": t["event_type"],
                        "emulation_id": emu.id, "emulation_version": emu.version, "source": t.get("source")})
        return out

    @classmethod
    def get_status(cls) -> Dict[str, Any]:
        return cls._state.read()

    @classmethod
    def set_running(cls, running: bool, scenario: Optional[str] = None, rate: Optional[int] = None) -> None:
        cls._state.update(is_running=running, active_scenario=scenario,
                          rate_per_minute=max(1, min(120, int(rate))) if rate else None)

    @staticmethod
    def to_event(record: Dict[str, Any], threat: Dict[str, Any]) -> SecurityEventCreate:
        payload = dict(record.get("payload_json") or {})
        payload["simulated_session_id"] = str(uuid.uuid4())[:8]
        truth = record.get("threat") or {}
        if truth.get("emulation_id"):
            payload["emulation_id"] = truth["emulation_id"]
        return SecurityEventCreate(
            event_type=record["event_type"], source_ip=record["source_ip"], destination_ip=record["destination_ip"],
            protocol=record["protocol"], port=record.get("port") or None, severity=record["severity"],
            mitre_technique_id=threat.get("mitre_technique") if truth else None,
            signature_name=record["signature_name"], payload_json=payload, is_simulated=True)

    @classmethod
    async def generate_burst(cls, emu, count: int = 5, pool=None) -> List[SecurityEventCreate]:
        """``count`` events from an approved emulation (sandboxed run)."""
        if pool is None:
            from app.emulation.registry import pool as default_pool

            pool = default_pool
        records = await pool.take_now(emu, count)
        events = [cls.to_event(r, emu.threat) for r in records[:count]]
        cls._state.record_generated(len(events))
        return events
