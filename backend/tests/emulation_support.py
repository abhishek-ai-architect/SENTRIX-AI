"""Test helpers: run the seed emulations through the real sandbox child (locally) so tests use
the same data-driven attack traffic the simulators do, with no hardcoded scenarios."""
from __future__ import annotations

import asyncio
import json
from collections import deque
from functools import lru_cache
from typing import Any, Dict, List, Tuple

from app.emulation import records as rec
from app.emulation.registry import ApprovedEmulation, EmulationRegistry, RecordPool
from app.emulation.runner import _local_run
from app.threats.catalog import load_seed_emulations, load_seed_threats

SEED_THREATS: Dict[str, Dict[str, Any]] = {t["key"]: t for t in load_seed_threats()}
SEED_EMULATIONS: Dict[Tuple[str, str], Dict[str, Any]] = {(e["threat"], e["surface"]): e for e in load_seed_emulations()}


def profile(key: str) -> Dict[str, Any]:
    t = SEED_THREATS[key]
    return {"id": f"threat-{key}", "key": key, "name": t["name"], "kind": t.get("kind", "ATTACK"), "source": "SEED",
            "category": t["category"], "mitre_technique": t.get("mitre_technique"), "severity": t["severity"],
            "event_type": t["event_type"], "description": t.get("description", ""),
            "procedure": t.get("procedure") or [], "observables": t.get("observables") or {}, "evidence": [],
            "learned_by": "seed", "first_document_id": None}


def run_raw(code: str, surface: str = "WEB", count: int = 60, seed: int = 9, salt: str = "") -> Dict[str, Any]:
    body = json.dumps({"code": code, "count": count, "seed": seed, "salt": salt,
                       "surface": "event" if surface == "EVENT" else "web"}).encode()
    return _local_run(body)


@lru_cache(maxsize=64)
def _seed_records(key: str, surface: str, count: int, seed: int) -> str:
    out = run_raw(SEED_EMULATIONS[(key, surface)]["code"], surface, count, seed, key)
    assert out.get("ok"), out
    normalized, issues = rec.normalize(out["records"], surface, profile(key), f"seed-{key}-{surface}")
    assert not issues, issues
    return json.dumps(normalized)


def seed_records(key: str, surface: str = "WEB", count: int = 200, seed: int = 9) -> List[Dict[str, Any]]:
    """Fresh copies of a seed emulation's normalized output."""
    return json.loads(_seed_records(key, surface, count, seed))


def attack_records(key: str, surface: str = "WEB", count: int = 200, seed: int = 9) -> List[Dict[str, Any]]:
    return [r for r in seed_records(key, surface, count, seed) if r.get("threat")]


def approved(key: str, surface: str = "WEB") -> ApprovedEmulation:
    e = SEED_EMULATIONS[(key, surface)]
    return ApprovedEmulation(id=f"seed-{key}-{surface}", version=1, surface=surface, code=e["code"],
                             rate_per_second=float(e["rate_per_second"]), name=e["name"],
                             description=e["description"], threat=profile(key))


def seed_registry() -> EmulationRegistry:
    """A registry holding every seed emulation as APPROVED (no database)."""
    async def loader(factory=None):
        items = [approved(k, s) for k, s in SEED_EMULATIONS]
        return ("seed",), items

    async def probe(factory=None):
        return ("seed",)

    reg = EmulationRegistry(loader=loader, version_probe=probe)
    reg.load([approved(k, s) for k, s in SEED_EMULATIONS], ("seed",))
    return reg


class LocalPool(RecordPool):
    """RecordPool that runs the sandbox child locally (no SANDBOX_URL in tests)."""

    def __init__(self, seed: int = 9):
        super().__init__()
        self._seed = seed

    async def fill(self, emu: ApprovedEmulation) -> int:
        self._seed += 1
        out = await asyncio.to_thread(run_raw, emu.code, emu.surface, 200, self._seed, emu.key)
        if not out.get("ok"):
            self._failed(emu, str(out.get("error")))
            return 0
        normalized, _ = rec.normalize(out["records"], emu.surface, emu.threat, emu.id)
        self._buffers.setdefault(emu.id, deque()).extend(normalized)
        return len(normalized)
