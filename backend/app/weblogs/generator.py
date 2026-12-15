"""Synthetic web access-log generator for the live log console.

Produces the *normal* traffic of a fictional web application (no network traffic is sent
anywhere): browsing, API calls, logins, checkouts. Attack traffic is not hardcoded here: it comes
from approved, AI-written emulations (``app.emulation``) that the hub mixes in. ``baseline()``
is also the known-good traffic every learned detection is validated against.

All addresses come from the RFC 5737 documentation ranges (192.0.2.0/24, 198.51.100.0/24,
203.0.113.0/24) or private ranges, and the host is a reserved ``.lab`` name.
"""
from __future__ import annotations

import random
import uuid
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional, Tuple

APP_HOST = "shop.sentrix.lab"

LEVEL_RANK = {"INFO": 0, "WARN": 1, "ERROR": 2, "CRITICAL": 3}

_BROWSERS = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15",
    "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36",
]
_CUSTOMER_IPS = [f"10.20.{a}.{b}" for a in (4, 7, 12) for b in (11, 23, 37, 58, 91, 104, 142, 199)]


def _doc_ip(rng: random.Random, prefixes: Tuple[str, ...] = ("192.0.2", "198.51.100", "203.0.113")) -> str:
    return f"{rng.choice(prefixes)}.{rng.randint(2, 254)}"


class WebTrafficGenerator:
    """Baseline (normal customer) traffic."""

    def __init__(self, seed: Optional[int] = None, clock: Callable[[], datetime] | None = None):
        self.rng = random.Random(seed)
        self.clock = clock or (lambda: datetime.now(timezone.utc))

    # ------------------------------------------------------------------ helpers
    def _record(self, *, method: str, path: str, status: int, ip: str, ua: str, latency: float,
                size: int, level: str = "INFO", message: str = "", query: str = "",
                threat: Optional[Dict[str, Any]] = None, referer: str = "-") -> Dict[str, Any]:
        if level == "INFO":
            if status >= 500:
                level = "ERROR"
            elif status in (401, 403, 429):
                level = "WARN"
        return {
            "id": uuid.UUID(int=self.rng.getrandbits(128)).hex[:16],
            "timestamp": self.clock().isoformat(),
            "host": APP_HOST,
            "method": method,
            "path": path,
            "query": query,
            "status": status,
            "latency_ms": round(latency, 1),
            "bytes": size,
            "client_ip": ip,
            "user_agent": ua,
            "referer": referer,
            "level": level,
            "message": message or self._default_message(status),
            "threat": threat,
        }

    @staticmethod
    def _default_message(status: int) -> str:
        if status >= 500:
            return "Upstream error"
        if status == 429:
            return "Rate limit exceeded"
        if status == 404:
            return "Not found"
        if status in (401, 403):
            return "Access denied"
        return "OK"

    # ------------------------------------------------------------------ baseline
    def baseline(self) -> Dict[str, Any]:
        rng = self.rng
        ip = rng.choice(_CUSTOMER_IPS)
        ua = rng.choice(_BROWSERS)
        roll = rng.random()
        if roll < 0.22:
            asset = rng.choice(["app.4f2c.js", "vendor.91ab.js", "styles.77e0.css", "logo.svg", "hero.webp"])
            status = 304 if rng.random() < 0.35 else 200
            return self._record(method="GET", path=f"/static/{asset}", status=status, ip=ip, ua=ua,
                                latency=rng.uniform(2, 18), size=0 if status == 304 else rng.randint(4_000, 380_000))
        if roll < 0.40:
            pid = rng.randint(1000, 1240)
            status = 404 if rng.random() < 0.03 else 200
            return self._record(method="GET", path=f"/products/{pid}", status=status, ip=ip, ua=ua,
                                latency=rng.uniform(25, 120), size=rng.randint(18_000, 64_000), referer="/products")
        if roll < 0.52:
            return self._record(method="GET", path="/api/products", query=f"page={rng.randint(1, 9)}&sort=popular",
                                status=200, ip=ip, ua=ua, latency=rng.uniform(30, 140), size=rng.randint(6_000, 22_000))
        if roll < 0.62:
            return self._record(method="GET", path="/", status=200, ip=ip, ua=ua,
                                latency=rng.uniform(20, 90), size=rng.randint(30_000, 70_000))
        if roll < 0.72:
            method = rng.choice(["GET", "POST", "POST", "DELETE"])
            status = {"GET": 200, "POST": 201, "DELETE": 204}[method]
            return self._record(method=method, path="/api/cart/items", status=status, ip=ip, ua=ua,
                                latency=rng.uniform(15, 80), size=rng.randint(200, 2_400))
        if roll < 0.79:
            ok = rng.random() > 0.08  # normal users mistype passwords now and then
            return self._record(method="POST", path="/api/auth/login", status=200 if ok else 401, ip=ip, ua=ua,
                                latency=rng.uniform(80, 220), size=420 if ok else 96,
                                message="Login succeeded" if ok else "Invalid credentials")
        if roll < 0.85:
            status = 201 if rng.random() > 0.01 else 500
            return self._record(method="POST", path="/api/checkout", status=status, ip=ip, ua=ua,
                                latency=rng.uniform(180, 650), size=rng.randint(600, 1_800),
                                message="Order placed" if status == 201 else "Payment provider error")
        if roll < 0.92:
            return self._record(method="GET", path="/api/search", query=f"q={rng.choice(['sneakers', 'headphones', 'desk+lamp', 'backpack', 'coffee'])}",
                                status=200, ip=ip, ua=ua, latency=rng.uniform(40, 160), size=rng.randint(4_000, 16_000))
        if roll < 0.97:
            return self._record(method="GET", path="/account/orders", status=200, ip=ip, ua=ua,
                                latency=rng.uniform(40, 130), size=rng.randint(8_000, 24_000))
        return self._record(method="GET", path="/healthz", status=200, ip="10.0.0.5", ua="kube-probe/1.31",
                            latency=rng.uniform(1, 4), size=2)

    # ------------------------------------------------------------------ batching
    def tick(self, seconds: float, rate_per_second: float) -> List[Dict[str, Any]]:
        """Baseline records for one time slice (Poisson-ish count)."""
        return [self.baseline() for _ in range(self.count(rate_per_second, seconds))]

    def count(self, rate: float, seconds: float) -> int:
        expected = max(0.0, rate * seconds)
        whole = int(expected)
        return whole + (1 if self.rng.random() < expected - whole else 0)
