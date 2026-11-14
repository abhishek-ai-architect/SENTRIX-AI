import asyncio
from datetime import datetime, timezone
import random
from typing import Any, Dict, List, Optional
import uuid

from app.events.schemas import SecurityEventCreate


class AttackSimulator:
    _instance: Optional["AttackSimulator"] = None
    _is_running: bool = False
    _active_scenario: Optional[str] = "BRUTE_FORCE"
    _rate_per_minute: int = 12
    _total_generated: int = 0
    _last_burst_timestamp: Optional[datetime] = None

    SCENARIOS = {
        "BRUTE_FORCE": {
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
    def get_instance(cls) -> "AttackSimulator":
        if cls._instance is None:
            cls._instance = AttackSimulator()
        return cls._instance

    @classmethod
    def get_status(cls) -> Dict[str, Any]:
        return {
            "is_running": cls._is_running,
            "active_scenario": cls._active_scenario,
            "rate_per_minute": cls._rate_per_minute,
            "total_events_generated": cls._total_generated,
            "last_burst_timestamp": cls._last_burst_timestamp
        }

    @classmethod
    def set_running(cls, running: bool, scenario: Optional[str] = None, rate: Optional[int] = None) -> None:
        cls._is_running = running
        if scenario:
            cls._active_scenario = scenario
        if rate:
            cls._rate_per_minute = rate

    @classmethod
    def generate_single_event(cls, scenario_key: Optional[str] = None) -> SecurityEventCreate:
        """Generate a realistic single security event object."""
        key = scenario_key or cls._active_scenario or "BRUTE_FORCE"
        config = cls.SCENARIOS.get(key, cls.SCENARIOS["BRUTE_FORCE"])

        source_ip = random.choice(config["source_ips"])
        dest_ip = random.choice(config["dest_ips"])
        payload = random.choice(config["payloads"]).copy()
        payload["simulated_session_id"] = str(uuid.uuid4())[:8]

        port = config.get("port")
        if port is None and "ports_list" in config:
            port = random.choice(config["ports_list"])
        elif port is None:
            port = random.choice([80, 443, 8080, 22])

        cls._total_generated += 1
        cls._last_burst_timestamp = datetime.now(timezone.utc)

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
    def generate_burst(cls, scenario_key: str, count: int = 5) -> List[SecurityEventCreate]:
        """Generate a multi-event attack burst."""
        events = []
        for _ in range(count):
            events.append(cls.generate_single_event(scenario_key))
        return events

