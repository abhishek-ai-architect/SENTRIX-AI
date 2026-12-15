"""Execute emulation code in the sandbox and return its raw records.

Production runs go to the isolated ``sandbox`` service (``SANDBOX_URL``). Tests and local
development may run the same child process locally (``SANDBOX_ALLOW_LOCAL``). There is no
silent fallback: without a sandbox the run fails closed.
"""
from __future__ import annotations

import asyncio
import json
import subprocess
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

from app.core.config import settings
from app.emulation.sandbox import policy

CHILD = Path(__file__).parent / "sandbox" / "child.py"
WALL_SECONDS = 12.0


@dataclass
class RunResult:
    ok: bool
    records: List[Dict[str, Any]] = field(default_factory=list)
    logs: List[str] = field(default_factory=list)
    error: Optional[str] = None
    kind: Optional[str] = None
    line: Optional[int] = None
    duration_ms: int = 0
    overflow: int = 0                     # records yielded past ctx.count (discarded)

    def describe_error(self) -> str:
        where = f" (line {self.line})" if self.line else ""
        return f"{self.kind or 'Error'}{where}: {self.error}"


class SandboxUnavailable(RuntimeError):
    pass


def _local_run(body: bytes) -> Dict[str, Any]:
    try:
        proc = subprocess.run([sys.executable, "-I", str(CHILD)], input=body, capture_output=True,
                              timeout=WALL_SECONDS, env={"PYTHONHASHSEED": "0"})
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": f"run exceeded {WALL_SECONDS:.0f} s", "kind": "Timeout"}
    out = proc.stdout.decode("utf-8", "replace").strip()
    if not out:
        return {"ok": False, "error": "emulation killed (CPU or memory limit)", "kind": "ResourceLimit"}
    return json.loads(out)


async def run_code(code: str, surface: str, count: int = 60, seed: Optional[int] = None,
                   salt: Optional[str] = None) -> RunResult:
    """Run ``generate(ctx)``; policy violations are rejected before anything executes."""
    verdict = policy.check(code)
    if not verdict.ok:
        return RunResult(False, error=verdict.message(), kind="PolicyViolation")
    body = json.dumps({"code": code, "count": int(count), "seed": seed, "salt": salt or "",
                       "surface": "event" if surface.upper() == "EVENT" else "web"}).encode()
    started = time.perf_counter()
    if settings.SANDBOX_URL:
        import httpx

        try:
            async with httpx.AsyncClient(timeout=WALL_SECONDS + 3) as client:
                resp = await client.post(settings.SANDBOX_URL.rstrip("/") + "/run", content=body,
                                         headers={"Content-Type": "application/json"})
            data = resp.json()
        except Exception as exc:
            raise SandboxUnavailable(f"sandbox unreachable: {exc}") from exc
    elif settings.SANDBOX_ALLOW_LOCAL:
        data = await asyncio.to_thread(_local_run, body)
    else:
        raise SandboxUnavailable("no sandbox configured (set SANDBOX_URL)")
    duration = int((time.perf_counter() - started) * 1000)
    if not data.get("ok"):
        return RunResult(False, logs=data.get("logs") or [], error=str(data.get("error"))[:800],
                         kind=data.get("kind"), line=data.get("line"), duration_ms=duration)
    return RunResult(True, records=data.get("records") or [], logs=data.get("logs") or [], duration_ms=duration,
                     overflow=int(data.get("overflow") or 0))
