"""Synthetic web access-log generator for the live log console.

Produces realistic HTTP access-log records for a fictional web application (no network
traffic is sent anywhere). A baseline mix of normal browsing/API traffic can be overlaid with
suspicious-pattern scenarios, each at an intensity from 0 to 1. Records carry a ``level``
(INFO / WARN / ERROR / CRITICAL) and, for suspicious ones, a ``threat`` classification that the
hub can escalate into SENTRIX security events.

All addresses come from the RFC 5737 documentation ranges (192.0.2.0/24, 198.51.100.0/24,
203.0.113.0/24) or private ranges, and the host is a reserved ``.lab`` name.
"""
from __future__ import annotations

import random
import uuid
from dataclasses import dataclass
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


@dataclass(frozen=True)
class Scenario:
    key: str
    name: str
    description: str
    category: str
    mitre: Optional[str]
    severity: str
    # records per second at intensity 1.0
    max_rate: float


SCENARIOS: Dict[str, Scenario] = {
    s.key: s
    for s in [
        Scenario("CREDENTIAL_STUFFING", "Credential stuffing", "Bursts of failed logins from rotating addresses, "
                 "rate limiting, and an occasional login that succeeds after many failures.",
                 "CREDENTIAL_ACCESS", "T1110.004", "HIGH", 12.0),
        Scenario("WEB_SCANNER", "Vulnerability scanner", "Automated probing of well-known sensitive paths, "
                 "answered with 404 / 403.", "DISCOVERY", "T1595.003", "MEDIUM", 10.0),
        Scenario("SQLI_PROBE", "SQL injection probes", "Query parameters carrying SQL-injection signatures; "
                 "blocked by the WAF or causing server errors.", "INITIAL_ACCESS", "T1190", "CRITICAL", 4.0),
        Scenario("XSS_PROBE", "Cross-site scripting probes", "Script-injection signatures in search and review "
                 "fields, blocked by the WAF.", "INITIAL_ACCESS", "T1189", "HIGH", 4.0),
        Scenario("PATH_TRAVERSAL", "Path traversal probes", "Directory-traversal sequences in file download "
                 "parameters.", "INITIAL_ACCESS", "T1083", "HIGH", 3.0),
        Scenario("BOT_SCRAPING", "Aggressive scraping bot", "One client crawling the product catalogue far above "
                 "normal rates until it is throttled (429).", "COLLECTION", "T1119", "MEDIUM", 15.0),
        Scenario("ERROR_STORM", "Upstream outage", "Checkout and payment dependencies degrade: rising latency, "
                 "502 / 503 / 504 responses.", "IMPACT", None, "HIGH", 8.0),
    ]
}


class WebTrafficGenerator:
    """Stateful generator: scenarios keep a small amount of state (attacker addresses, failure streaks)."""

    def __init__(self, seed: Optional[int] = None, clock: Callable[[], datetime] | None = None):
        self.rng = random.Random(seed)
        self.clock = clock or (lambda: datetime.now(timezone.utc))
        self._stuffing_ips = [_doc_ip(self.rng, ("203.0.113",)) for _ in range(6)]
        self._stuffing_failures: Dict[str, int] = {}
        self._scanner_ip = _doc_ip(self.rng, ("198.51.100",))
        self._probe_ip = _doc_ip(self.rng, ("192.0.2",))
        self._bot_ip = _doc_ip(self.rng, ("198.51.100",))
        self._bot_hits = 0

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

    def _threat(self, key: str, signature: str) -> Dict[str, Any]:
        s = SCENARIOS[key]
        return {"scenario": key, "category": s.category, "signature": signature,
                "mitre": s.mitre, "severity": s.severity}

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

    # ------------------------------------------------------------------ scenarios
    def scenario(self, key: str) -> Dict[str, Any]:
        return getattr(self, f"_s_{key.lower()}")()

    def _s_credential_stuffing(self) -> Dict[str, Any]:
        rng = self.rng
        ip = rng.choice(self._stuffing_ips)
        streak = self._stuffing_failures.get(ip, 0)
        ua = rng.choice(["python-requests/2.32", "Go-http-client/2.0", _BROWSERS[0]])
        if streak >= 12 and rng.random() < 0.06:
            self._stuffing_failures[ip] = 0
            return self._record(method="POST", path="/api/auth/login", status=200, ip=ip, ua=ua,
                                latency=rng.uniform(90, 200), size=420, level="CRITICAL",
                                message=f"Login succeeded after {streak} consecutive failures",
                                threat=self._threat("CREDENTIAL_STUFFING", "Successful login after failure streak"))
        self._stuffing_failures[ip] = streak + 1
        if streak >= 8 and rng.random() < 0.4:
            return self._record(method="POST", path="/api/auth/login", status=429, ip=ip, ua=ua,
                                latency=rng.uniform(1, 6), size=64, message="Login rate limit exceeded",
                                threat=self._threat("CREDENTIAL_STUFFING", "Login rate limit triggered"))
        return self._record(method="POST", path="/api/auth/login", status=401, ip=ip, ua=ua,
                            latency=rng.uniform(70, 180), size=96,
                            message=f"Invalid credentials for {rng.choice(['j.doe', 'admin', 'support', 'm.chen', 'test'])}@example.com",
                            threat=self._threat("CREDENTIAL_STUFFING", "Repeated failed logins"))

    def _s_web_scanner(self) -> Dict[str, Any]:
        rng = self.rng
        path, status = rng.choice([
            ("/.env", 404), ("/.git/config", 404), ("/wp-login.php", 404), ("/phpmyadmin/", 404),
            ("/server-status", 403), ("/backup.zip", 404), ("/admin", 403), ("/actuator/env", 404),
            ("/config.json", 404), ("/.DS_Store", 404),
        ])
        return self._record(method=rng.choice(["GET", "GET", "HEAD"]), path=path, status=status, ip=self._scanner_ip,
                            ua=rng.choice(["Nuclei - Open-source project", "Mozilla/5.0 (compatible; Nikto/2.5)"]),
                            latency=rng.uniform(1, 9), size=150, level="WARN",
                            message="Probe for sensitive path", threat=self._threat("WEB_SCANNER", "Sensitive path probe"))

    def _s_sqli_probe(self) -> Dict[str, Any]:
        rng = self.rng
        vector = rng.choice(["id=1'+OR+'1'='1", "q=shoes'+UNION+SELECT+NULL--", "sort=price;--", "id=1+AND+SLEEP(5)"])
        blocked = rng.random() < 0.75
        return self._record(method="GET", path="/api/products", query=vector, status=403 if blocked else 500,
                            ip=self._probe_ip, ua="sqlmap/1.8", latency=rng.uniform(2, 8) if blocked else rng.uniform(900, 5200),
                            size=180, level="CRITICAL",
                            message="WAF blocked SQL injection signature" if blocked else "Database error on injected query",
                            threat=self._threat("SQLI_PROBE", "SQL injection signature in query"))

    def _s_xss_probe(self) -> Dict[str, Any]:
        rng = self.rng
        path, query = rng.choice([("/api/search", "q=%3Cscript%3Ealert(1)%3C/script%3E"),
                                  ("/api/reviews", "body=%3Cimg+src=x+onerror=alert(1)%3E"),
                                  ("/api/search", "q=javascript:alert(document.domain)")])
        return self._record(method="GET" if "search" in path else "POST", path=path, query=query, status=403,
                            ip=self._probe_ip, ua=_BROWSERS[2], latency=rng.uniform(2, 8), size=180, level="CRITICAL",
                            message="WAF blocked script injection signature",
                            threat=self._threat("XSS_PROBE", "Script injection signature"))

    def _s_path_traversal(self) -> Dict[str, Any]:
        rng = self.rng
        query = rng.choice(["file=../../../../etc/passwd", "file=..%2F..%2F..%2Fwindows%2Fwin.ini", "file=....//....//app/.env"])
        return self._record(method="GET", path="/api/invoices/download", query=query, status=rng.choice([400, 403]),
                            ip=self._probe_ip, ua="curl/8.10.1", latency=rng.uniform(2, 10), size=120, level="CRITICAL",
                            message="Traversal sequence rejected", threat=self._threat("PATH_TRAVERSAL", "Directory traversal sequence"))

    def _s_bot_scraping(self) -> Dict[str, Any]:
        rng = self.rng
        self._bot_hits += 1
        throttled = self._bot_hits > 40 and rng.random() < 0.6
        return self._record(method="GET", path=f"/products/{rng.randint(1000, 1240)}", status=429 if throttled else 200,
                            ip=self._bot_ip, ua="Mozilla/5.0 (compatible; DataHarvester/3.1)",
                            latency=rng.uniform(1, 5) if throttled else rng.uniform(25, 90),
                            size=64 if throttled else rng.randint(18_000, 64_000), level="WARN",
                            message="Client throttled" if throttled else "High-rate crawler",
                            threat=self._threat("BOT_SCRAPING", "Request rate far above baseline"))

    def _s_error_storm(self) -> Dict[str, Any]:
        rng = self.rng
        path = rng.choice(["/api/checkout", "/api/payments/authorize", "/api/cart/items", "/api/products"])
        status = rng.choice([502, 503, 504, 500])
        return self._record(method="POST" if "checkout" in path or "payments" in path else "GET", path=path,
                            status=status, ip=rng.choice(_CUSTOMER_IPS), ua=rng.choice(_BROWSERS),
                            latency=rng.uniform(3000, 30000) if status == 504 else rng.uniform(400, 2500),
                            size=rng.randint(100, 600), message={502: "Bad gateway from payment service",
                                                                  503: "Service unavailable", 504: "Upstream timeout",
                                                                  500: "Unhandled exception"}[status],
                            threat=self._threat("ERROR_STORM", "5xx error rate spike"))

    # ------------------------------------------------------------------ batching
    def tick(self, seconds: float, rate_per_second: float, scenarios: Dict[str, float]) -> List[Dict[str, Any]]:
        """Records for one time slice: Poisson-ish counts from the baseline rate and each scenario."""
        def count(rate: float) -> int:
            expected = max(0.0, rate * seconds)
            whole = int(expected)
            return whole + (1 if self.rng.random() < expected - whole else 0)

        out = [self.baseline() for _ in range(count(rate_per_second))]
        for key, intensity in scenarios.items():
            if key in SCENARIOS and intensity > 0:
                out.extend(self.scenario(key) for _ in range(count(SCENARIOS[key].max_rate * min(1.0, intensity))))
        self.rng.shuffle(out)
        return out
