"""The emulation SDK: everything ``generate(ctx)`` may use to describe attack telemetry.

Emulation code produces *records* (dicts) that look like what an attack leaves behind in the
fictional lab's logs. It never sends traffic anywhere. Two surfaces exist:

* ``web``   - HTTP access-log lines of the lab shop ``shop.sentrix.lab`` (``ctx.web``)
* ``event`` - host / network security telemetry from lab sensors (``ctx.event``)

All addresses come from RFC 5737 documentation ranges or private ranges.
"""
from __future__ import annotations

import random
from typing import Any, Dict, List, Optional, Sequence

DOC_RANGES = ("192.0.2", "198.51.100", "203.0.113")
USER_AGENTS = {
    "browser": [
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15",
        "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
    ],
    "mobile": ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"],
    "curl": ["curl/8.10.1"],
    "python": ["python-requests/2.32"],
    "go": ["Go-http-client/2.0"],
    "scanner": ["Mozilla/5.0 (compatible; Nikto/2.5)", "Nuclei - Open-source project"],
    "bot": ["Mozilla/5.0 (compatible; DataHarvester/3.1)"],
}
METHODS = ("GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS")
SEVERITIES = ("CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO")

SDK_REFERENCE = """\
def generate(ctx):              # required; yield (or return a list of) records, ctx.count of them
    ctx.count                   # how many records to produce
    ctx.random() / ctx.randint(a, b) / ctx.uniform(a, b) / ctx.choice(seq) / ctx.sample(seq, k)
    ctx.attacker_ip(slot=0)     # stable attacker address per slot (documentation ranges)
    ctx.customer_ip() / ctx.internal_ip(prefix="10.0.1")
    ctx.user_agent(kind)        # browser | mobile | curl | python | go | scanner | bot
    ctx.web(method, path, status=200, query="", client_ip=None, user_agent=None,
            latency_ms=None, bytes=None, message=None, level=None, signature=None, attack=True)
    ctx.benign()                # one normal record for this surface (attack=False), for realism
    ctx.event(event_type, source_ip, destination_ip, protocol="TCP", port=None,
              severity="HIGH", signature="...", payload={...}, attack=True)
    print(...)                  # captured and shown to the analyst
Allowed imports: random, math, string, itertools, datetime, json, base64, urllib.parse,
hashlib, re, collections, functools, statistics, uuid, ipaddress.
Blocked (the policy rejects the code): getattr, hasattr, setattr, delattr, eval, exec, compile,
open, input, globals, locals, vars, __import__, any name starting with "_" or attribute "__x__".
Use dict.get() and plain variables instead.
"""


class Context:
    """Passed to ``generate``. Private attributes are unreachable from emulation code."""

    def __init__(self, count: int, seed: Optional[int] = None, surface: str = "web", salt: str = ""):
        self.count = max(1, min(int(count), 5000))
        self.surface = surface
        self.rng = random.Random(seed)
        self._slots: Dict[int, str] = {}
        self._salt = str(salt or "")[:64]

    # --- randomness ---------------------------------------------------------------------
    def random(self) -> float:
        return self.rng.random()

    def randint(self, a: int, b: int) -> int:
        return self.rng.randint(a, b)

    def uniform(self, a: float, b: float) -> float:
        return self.rng.uniform(a, b)

    def choice(self, seq: Sequence[Any]) -> Any:
        return self.rng.choice(list(seq))

    def sample(self, seq: Sequence[Any], k: int) -> List[Any]:
        return self.rng.sample(list(seq), k)

    def gauss(self, mu: float, sigma: float) -> float:
        return self.rng.gauss(mu, sigma)

    # --- addresses and clients ------------------------------------------------------------
    def attacker_ip(self, slot: int = 0) -> str:
        slot = int(slot)
        if slot not in self._slots:
            # Stable per threat and slot (the salt), so each attack keeps its own sources across
            # runs and different threats do not share an address.
            rng = random.Random(f"{self._salt}:{slot}") if self._salt else self.rng
            self._slots[slot] = f"{rng.choice(DOC_RANGES)}.{rng.randint(2, 254)}"
        return self._slots[slot]

    def customer_ip(self) -> str:
        return f"10.20.{self.rng.choice((4, 7, 12))}.{self.rng.randint(11, 199)}"

    def internal_ip(self, prefix: str = "10.0.1") -> str:
        return f"{prefix}.{self.rng.randint(2, 254)}"

    def user_agent(self, kind: str = "browser") -> str:
        return self.rng.choice(USER_AGENTS.get(kind, USER_AGENTS["browser"]))

    # --- records ----------------------------------------------------------------------------
    def web(self, method: str, path: str, status: int = 200, query: str = "", client_ip: Optional[str] = None,
            user_agent: Optional[str] = None, latency_ms: Optional[float] = None, bytes: Optional[int] = None,
            message: Optional[str] = None, level: Optional[str] = None, signature: Optional[str] = None,
            referer: str = "-", attack: bool = True) -> Dict[str, Any]:
        status = int(status)
        return {
            "kind": "web",
            "method": str(method).upper(),
            "path": str(path),
            "query": str(query or ""),
            "status": status,
            "client_ip": client_ip or self.attacker_ip(),
            "user_agent": user_agent or self.user_agent("browser"),
            "latency_ms": round(float(latency_ms if latency_ms is not None else self.uniform(5, 120)), 1),
            "bytes": int(bytes if bytes is not None else self.randint(120, 4000)),
            "message": message,
            "level": level,
            "referer": str(referer),
            "signature": signature,
            "attack": bool(attack),
        }

    def benign(self) -> Dict[str, Any]:
        if self.surface == "event":  # normal sensor telemetry: an allowed internal connection
            port = self.choice([443, 53, 123, 5432])
            return self.event("NETWORK_CONNECTION", self.internal_ip(), self.internal_ip(),
                              protocol="UDP" if port in (53, 123) else "TCP", port=port, severity="INFO",
                              signature="Allowed connection",
                              payload={"action": "allow", "bytes": self.randint(400, 9000)}, attack=False)
        path, status, query = self.choice([
            ("/", 200, ""), ("/products/1042", 200, ""), ("/api/products", 200, "page=2&sort=popular"),
            ("/api/cart/items", 201, ""), ("/static/app.4f2c.js", 304, ""), ("/api/search", 200, "q=backpack"),
        ])
        return self.web("POST" if path == "/api/cart/items" else "GET", path, status, query=query,
                        client_ip=self.customer_ip(), user_agent=self.user_agent("browser"),
                        message="OK", attack=False)

    def event(self, event_type: str, source_ip: str, destination_ip: str, protocol: str = "TCP",
              port: Optional[int] = None, severity: str = "HIGH", signature: str = "",
              payload: Optional[Dict[str, Any]] = None, attack: bool = True) -> Dict[str, Any]:
        return {
            "kind": "event",
            "event_type": str(event_type).upper(),
            "source_ip": str(source_ip),
            "destination_ip": str(destination_ip),
            "protocol": str(protocol).upper(),
            "port": None if port is None else int(port),
            "severity": str(severity).upper(),
            "signature": str(signature),
            "payload": dict(payload or {}),
            "attack": bool(attack),
        }
