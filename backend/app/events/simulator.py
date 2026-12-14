"""Event-level attack simulator for the /simulator page.

Only attacks SENTRIX has learned (``app.learning.coverage.EVENT_REQUIREMENTS``) may be run:
the router filters and gates scenarios on the learned patterns. The Auto Feeder state lives
in Redis so the API (which toggles it) and the Celery worker (which generates the events)
share it; without Redis it falls back to process memory (tests, local scripts).
"""
from datetime import datetime, timezone
import logging
import random
from typing import Any, Dict, List, Optional
import uuid

from app.events.schemas import SecurityEventCreate

logger = logging.getLogger(__name__)

_STATE_KEY = "sentrix:simulator:state"
_DEFAULT_STATE: Dict[str, Any] = {"is_running": False, "active_scenario": "BRUTE_FORCE",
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
            state["active_scenario"] = raw.get("active_scenario") or _DEFAULT_STATE["active_scenario"]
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

    SCENARIOS = {
        "BRUTE_FORCE": {
            "category": 'Credential Access',
            "description": 'Credential brute force against SSH: rapid failed password attempts for root/admin/deploy from rotating sources.',
            "vector": 'sshd: Failed password for root from 198.51.100.42 port 22 ssh2',
            "name": "SSH Brute Force Attack",
            "event_type": "AUTH_FAILURE",
            "protocol": "SSH",
            "port": 22,
            "severity": "HIGH",
            "mitre_id": "T1110.001",
            "signature": "SSH Failed Password for root/admin",
            "source_ips": ["198.51.100.42", "198.51.100.89", "203.0.113.15"],
            "dest_ips": ["10.0.1.15", "10.0.1.20"],
            "payloads": [
                {"user": "root", "auth_method": "password", "attempt": 1, "client_version": "OpenSSH_7.4"},
                {"user": "admin", "auth_method": "password", "attempt": 2, "client_version": "OpenSSH_7.4"},
                {"user": "deploy", "auth_method": "password", "attempt": 3, "client_version": "OpenSSH_7.4"},
                {"user": "ubuntu", "auth_method": "password", "attempt": 4, "client_version": "libssh_0.8"}
            ]
        },
        "PORT_SCAN": {
            "category": 'Discovery',
            "description": 'Horizontal TCP SYN stealth sweep across subnet services (21, 22, 445, 3389, ...) to map exposed services.',
            "vector": 'SYN_STEALTH flags=S -> 10.0.2.0/24 ports 21,22,445,3389,8443',
            "name": "Horizontal Subnet Port Reconnaissance",
            "event_type": "PORT_SCAN",
            "protocol": "TCP",
            "port": None,  # varies
            "severity": "MEDIUM",
            "mitre_id": "T1046",
            "signature": "TCP SYN Stealth Port Probe",
            "source_ips": ["198.51.100.104", "192.0.2.77"],
            "dest_ips": ["10.0.2.5", "10.0.2.10", "10.0.2.15"],
            "ports_list": [21, 22, 23, 25, 80, 110, 443, 445, 1433, 3306, 3389, 8080, 8443],
            "payloads": [
                {"scan_type": "SYN_STEALTH", "flags": "S", "window_size": 1024, "ttl": 48}
            ]
        },
        "SQLI": {
            "category": 'Initial Access',
            "description": 'SQL injection fragments (tautologies, UNION SELECT, stacked queries) sent to web API parameters.',
            "vector": "GET /api/v1/customers?id=1' OR '1'='1",
            "name": "Web API SQL Injection Infiltration",
            "event_type": "SQL_INJECTION",
            "protocol": "HTTP",
            "port": 443,
            "severity": "CRITICAL",
            "mitre_id": "T1190",
            "signature": "SQL Injection Fragment in Query Parameter",
            "source_ips": ["203.0.113.99", "198.51.100.210"],
            "dest_ips": ["10.0.3.50"],
            "payloads": [
                {"path": "/api/v1/customers", "param": "id", "vector": "1' OR '1'='1", "http_method": "GET", "status_code": 500},
                {"path": "/api/v1/search", "param": "query", "vector": "admin' UNION SELECT null, username, password_hash FROM auth_users--", "http_method": "POST", "status_code": 200},
                {"path": "/api/v1/orders", "param": "order_id", "vector": "1; DROP TABLE audit_temp;--", "http_method": "POST", "status_code": 403}
            ]
        },
        "RANSOMWARE": {
            "category": 'Command & Control',
            "description": 'Compromised endpoint emits encrypted, fixed-interval C2 heartbeats while touching canary files.',
            "vector": 'beacon_interval=45s entropy=7.96 -> 198.51.100.254:443',
            "name": "Ransomware Command & Control Beacon",
            "event_type": "MALWARE_BEACON",
            "protocol": "HTTPS",
            "port": 443,
            "severity": "CRITICAL",
            "mitre_id": "T1071.001",
            "signature": "BlackCat/ALPHV C2 Encrypted Heartbeat",
            "source_ips": ["10.0.4.88"],  # Internal compromised endpoint
            "dest_ips": ["198.51.100.254", "203.0.113.18"],
            "payloads": [
                {"beacon_interval_sec": 45, "jitter_pct": 12, "entropy": 7.92, "ja3_hash": "6734f37431670b3ab4292b8f60f29984"},
                {"beacon_interval_sec": 45, "entropy": 7.96, "canary_touched": "C:\\Shares\\Accounting\\FINANCIAL_2026.locked"}
            ]
        },
        "PRIVILEGE_ESCALATION": {
            "category": 'Privilege Escalation',
            "description": 'Local sudo heap overflow (CVE-2021-3156, Baron Samedit) yields an effective UID of 0.',
            "vector": "sudoedit -s '\\\\' 1  (orig_uid=1001 -> euid=0)",
            "name": "Kernel Sudo Exploit / Privilege Escalation",
            "event_type": "PRIVILEGE_ESCALATION",
            "protocol": "LOCAL",
            "port": None,
            "severity": "CRITICAL",
            "mitre_id": "T1068",
            "signature": "Baron Samedit CVE-2021-3156 Sudo Exploit",
            "source_ips": ["10.0.1.15"],
            "dest_ips": ["10.0.1.15"],
            "payloads": [
                {"binary": "/usr/bin/sudo", "args": "-s '\\' 1", "parent_proc": "bash", "euid": 0, "orig_uid": 1001}
            ]
        },
        "EXFILTRATION": {
            "category": 'Exfiltration',
            "description": 'Data encoded into high-volume DNS TXT queries towards an attacker-controlled domain.',
            "vector": 'TXT dGhpcyBpcyBhbiBleGZpbC4u.exfil-c2.attacker.net (4 MB out)',
            "name": "Covert Data Exfiltration via DNS Tunnel",
            "event_type": "DATA_EXFILTRATION",
            "protocol": "DNS",
            "port": 53,
            "severity": "HIGH",
            "mitre_id": "T1048",
            "signature": "DNS TXT Query Volume Anomaly",
            "source_ips": ["10.0.1.20"],
            "dest_ips": ["8.8.8.8"],
            "payloads": [
                {"query": "dGhpcyBpcyBhbiBleGZpbCB0ZXN0.exfil-c2.attacker.net", "record_type": "TXT", "bytes_out": 4096000}
            ]
        }
    }

    @classmethod
    def scenario_metadata(cls) -> List[Dict[str, Any]]:
        return [{"key": k, "name": c["name"], "category": c["category"], "description": c["description"],
                 "vector": c["vector"], "mitre": c.get("mitre_id"), "severity": c["severity"],
                 "event_type": c["event_type"]} for k, c in cls.SCENARIOS.items()]

    @classmethod
    def get_status(cls) -> Dict[str, Any]:
        return cls._state.read()

    @classmethod
    def set_running(cls, running: bool, scenario: Optional[str] = None, rate: Optional[int] = None) -> None:
        if scenario and scenario not in cls.SCENARIOS:
            raise ValueError(f"Unknown scenario {scenario}")
        cls._state.update(is_running=running, active_scenario=scenario,
                          rate_per_minute=max(1, min(120, int(rate))) if rate else None)

    @classmethod
    def build_event(cls, scenario_key: str) -> SecurityEventCreate:
        """Generate one realistic security event for a scenario."""
        if scenario_key not in cls.SCENARIOS:
            raise ValueError(f"Unknown scenario {scenario_key}")
        config = cls.SCENARIOS[scenario_key]

        source_ip = random.choice(config["source_ips"])
        dest_ip = random.choice(config["dest_ips"])
        payload = random.choice(config["payloads"]).copy()
        payload["simulated_session_id"] = str(uuid.uuid4())[:8]

        port = config.get("port")
        if port is None and "ports_list" in config:
            port = random.choice(config["ports_list"])
        elif port is None:
            port = random.choice([80, 443, 8080, 22])

        return SecurityEventCreate(
            event_type=config["event_type"],
            source_ip=source_ip,
            destination_ip=dest_ip,
            protocol=config["protocol"],
            port=port,
            severity=config["severity"],
            mitre_technique_id=config.get("mitre_id"),
            signature_name=config["signature"],
            payload_json=payload,
            is_simulated=True
        )

    @classmethod
    def generate_single_event(cls, scenario_key: Optional[str] = None) -> SecurityEventCreate:
        key = scenario_key or cls.get_status()["active_scenario"] or "BRUTE_FORCE"
        event = cls.build_event(key)
        cls._state.record_generated(1)
        return event

    @classmethod
    def generate_burst(cls, scenario_key: str, count: int = 5) -> List[SecurityEventCreate]:
        """Generate a multi-event attack burst."""
        events = [cls.build_event(scenario_key) for _ in range(count)]
        cls._state.record_generated(len(events))
        return events
