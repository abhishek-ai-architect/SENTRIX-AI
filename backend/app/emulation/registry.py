"""Approved emulations, ready for the simulators.

``EmulationRegistry`` mirrors the APPROVED emulation per (threat, surface) from the database,
re-reading only when the approved set changes (polled like the pattern matcher). Simulators
never run unapproved code.

``RecordPool`` keeps a buffer of records per emulation: the code runs in the sandbox in batches
(different seed each time) in the background, and the live hub takes records from the buffer,
so a 0.25 s generator tick never waits on a sandbox round trip.
"""
from __future__ import annotations

import asyncio
import logging
import random
import time
import uuid
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Deque, Dict, List, Optional, Tuple

from app.emulation import records as rec
from app.emulation.runner import SandboxUnavailable, run_code

logger = logging.getLogger("sentrix.emulation")

POLL_SECONDS = 5.0
BATCH = 200
LOW_WATER = 60
FAILURE_BACKOFF_SECONDS = 30.0


@dataclass(frozen=True)
class ApprovedEmulation:
    id: str
    version: int
    surface: str
    code: str
    rate_per_second: float
    name: str
    description: str
    threat: Dict[str, Any] = field(hash=False, compare=False)

    @property
    def key(self) -> str:
        return self.threat["key"]

    @property
    def operational(self) -> bool:
        return self.threat.get("kind") != "ATTACK"


async def _load_approved(factory=None) -> Tuple[Any, List[ApprovedEmulation]]:
    from sqlalchemy import select

    from app.core.database import AsyncSessionLocal
    from app.emulation.service import threat_profile
    from app.models.threat import EMULATION_APPROVED, Emulation, Threat

    async with (factory or AsyncSessionLocal)() as session:
        rows = (await session.execute(
            select(Emulation, Threat).join(Threat, Threat.id == Emulation.threat_id)
            .where(Emulation.status == EMULATION_APPROVED, Threat.status == "ACTIVE"))).all()
        from app.threats.catalog import refresh as refresh_catalog

        await refresh_catalog(session)  # keep this process's threat catalogue in step
    items = [ApprovedEmulation(id=e.id, version=e.version, surface=e.surface, code=e.code,
                               rate_per_second=float(e.rate_per_second), name=e.name, description=e.description,
                               threat=threat_profile(t)) for e, t in rows]
    return tuple(sorted(i.id for i in items)), items


async def _approved_version(factory=None) -> Any:
    from sqlalchemy import func, select

    from app.core.database import AsyncSessionLocal
    from app.models.threat import EMULATION_APPROVED, Emulation, Threat

    async with (factory or AsyncSessionLocal)() as session:
        row = (await session.execute(
            select(func.count(Emulation.id), func.max(Emulation.updated_at), func.max(Threat.updated_at))
            .join(Threat, Threat.id == Emulation.threat_id)
            .where(Emulation.status == EMULATION_APPROVED))).one()
    return tuple(str(v) for v in row)


class EmulationRegistry:
    def __init__(self, loader=_load_approved, version_probe=_approved_version):
        self._loader = loader
        self._probe = version_probe
        self._by_surface: Dict[str, Dict[str, ApprovedEmulation]] = {"WEB": {}, "EVENT": {}}
        self._version: Any = None
        self._checked_at = 0.0
        self._lock = asyncio.Lock()

    def load(self, items: List[ApprovedEmulation], version: Any = None) -> None:
        by: Dict[str, Dict[str, ApprovedEmulation]] = {"WEB": {}, "EVENT": {}}
        for item in items:
            by.setdefault(item.surface, {})[item.key] = item
        self._by_surface = by
        self._version = version

    def surface(self, surface: str) -> Dict[str, ApprovedEmulation]:
        return self._by_surface.get(surface.upper(), {})

    def get(self, surface: str, key: str) -> Optional[ApprovedEmulation]:
        return self.surface(surface).get(key)

    async def refresh_if_stale(self, force: bool = False) -> bool:
        """True if the approved set changed."""
        if not force and time.monotonic() - self._checked_at < POLL_SECONDS:
            return False
        async with self._lock:
            if not force and time.monotonic() - self._checked_at < POLL_SECONDS:
                return False
            self._checked_at = time.monotonic()
            try:
                probe = await self._probe()
                if probe == getattr(self, "_probe_value", object()) and not force:
                    return False
                version, items = await self._loader()
            except Exception as exc:  # database unavailable: keep serving the last approved set
                logger.debug("Emulation registry not refreshed: %s", exc)
                return False
            self._probe_value = probe
            changed = version != self._version or force
            self.load(items, version)
            return changed

    async def refresh_with(self, factory) -> None:
        version, items = await self._loader(factory)
        self.load(items, version)
        self._checked_at = time.monotonic()


class RecordPool:
    """Pre-generated, normalized records per approved emulation."""

    def __init__(self):
        self._buffers: Dict[str, Deque[Dict[str, Any]]] = {}
        self._filling: Dict[str, asyncio.Task] = {}
        self._failed_at: Dict[str, float] = {}
        self.last_error: Dict[str, str] = {}

    def available(self, emu: ApprovedEmulation) -> int:
        return len(self._buffers.get(emu.id, ()))

    def take(self, emu: ApprovedEmulation, n: int) -> List[Dict[str, Any]]:
        """Up to ``n`` records now (fresh ids and timestamps); refills in the background."""
        buf = self._buffers.setdefault(emu.id, deque())
        out = [self._stamp(buf.popleft()) for _ in range(min(n, len(buf)))]
        if len(buf) < LOW_WATER:
            self.schedule(emu)
        return out

    async def take_now(self, emu: ApprovedEmulation, n: int) -> List[Dict[str, Any]]:
        """``n`` records, running the sandbox as needed (bursts)."""
        out: List[Dict[str, Any]] = []
        for _ in range(4):
            out.extend(self.take(emu, n - len(out)))
            if len(out) >= n:
                break
            await self.fill(emu)
            if emu.id in self.last_error and not self.available(emu):
                raise RuntimeError(self.last_error[emu.id])
        return out

    def schedule(self, emu: ApprovedEmulation) -> None:
        task = self._filling.get(emu.id)
        if task is not None and not task.done():
            return
        if time.monotonic() - self._failed_at.get(emu.id, -1e9) < FAILURE_BACKOFF_SECONDS:
            return
        try:
            self._filling[emu.id] = asyncio.get_running_loop().create_task(self.fill(emu))
        except RuntimeError:  # no running loop (sync tests)
            pass

    async def fill(self, emu: ApprovedEmulation) -> int:
        try:
            result = await run_code(emu.code, emu.surface, count=BATCH, seed=random.randint(1, 2 ** 31), salt=emu.key)
        except SandboxUnavailable as exc:
            self._failed(emu, f"sandbox unavailable: {exc}")
            return 0
        if not result.ok:
            self._failed(emu, result.describe_error())
            return 0
        normalized, _ = rec.normalize(result.records, emu.surface, emu.threat, emu.id)
        if not normalized:
            self._failed(emu, "the emulation produced no valid records")
            return 0
        self._buffers.setdefault(emu.id, deque()).extend(normalized)
        self.last_error.pop(emu.id, None)
        return len(normalized)

    def _failed(self, emu: ApprovedEmulation, message: str) -> None:
        self._failed_at[emu.id] = time.monotonic()
        self.last_error[emu.id] = message
        logger.warning("Emulation %s v%s could not generate records: %s", emu.key, emu.version, message)

    def drop_except(self, keep_ids) -> None:
        keep = set(keep_ids)
        for emu_id in list(self._buffers):
            if emu_id not in keep:
                self._buffers.pop(emu_id, None)
                self.last_error.pop(emu_id, None)

    @staticmethod
    def _stamp(r: Dict[str, Any]) -> Dict[str, Any]:
        r = dict(r)
        if "client_ip" in r:  # web record
            r["id"] = uuid.uuid4().hex[:16]
            r["timestamp"] = datetime.now(timezone.utc).isoformat()
        return r


registry = EmulationRegistry()
pool = RecordPool()
