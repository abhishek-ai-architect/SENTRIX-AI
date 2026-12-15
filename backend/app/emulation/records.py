"""Turn raw SDK records into the platform's telemetry, rejecting anything malformed.

* web records become full access-log lines (the shape the live log console and the learned
  matcher use), with the threat as simulator ground truth on attack records;
* event records become ``SecurityEventCreate`` payloads for the ingest path.
"""
from __future__ import annotations

import ipaddress
import json
import re
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from app.emulation.sandbox.sdk import METHODS, SEVERITIES

APP_HOST = "shop.sentrix.lab"
LEVELS = ("INFO", "WARN", "ERROR", "CRITICAL")
_EVENT_TYPE = re.compile(r"^[A-Z][A-Z0-9_]{1,31}$")


def _ip(value: Any) -> str:
    return str(ipaddress.ip_address(str(value)))


def _level(status: int, level: Optional[str]) -> str:
    if level and str(level).upper() in LEVELS:
        return str(level).upper()
    if status >= 500:
        return "ERROR"
    if status in (401, 403, 429):
        return "WARN"
    return "INFO"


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


def ground_truth(threat: Dict[str, Any], signature: Optional[str], emulation_id: Optional[str] = None) -> Dict[str, Any]:
    return {"scenario": threat["key"], "category": threat.get("category"), "signature": signature or threat.get("name"),
            "mitre": threat.get("mitre_technique"), "severity": threat.get("severity"),
            "kind": threat.get("kind", "ATTACK"), "emulation_id": emulation_id}


def web_record(raw: Dict[str, Any], threat: Dict[str, Any], emulation_id: Optional[str] = None,
               now: Optional[datetime] = None) -> Dict[str, Any]:
    method = str(raw.get("method", "")).upper()
    if method not in METHODS:
        raise ValueError(f"method '{method}' is not an HTTP method")
    path = str(raw.get("path", ""))
    if not path.startswith("/") or len(path) > 2048:
        raise ValueError("path must start with '/' and be at most 2048 characters")
    status = int(raw.get("status", 0))
    if not 100 <= status <= 599:
        raise ValueError(f"status {status} is not an HTTP status")
    query = str(raw.get("query") or "")
    ua = str(raw.get("user_agent") or "")
    if len(query) > 4096 or len(ua) > 512:
        raise ValueError("query or user agent too long")
    latency = float(raw.get("latency_ms") or 0)
    size = int(raw.get("bytes") or 0)
    if not (0 <= latency <= 120_000 and 0 <= size <= 100_000_000):
        raise ValueError("latency or size out of range")
    attack = bool(raw.get("attack", True))
    return {
        "id": uuid.uuid4().hex[:16],
        "timestamp": (now or datetime.now(timezone.utc)).isoformat(),
        "host": APP_HOST,
        "method": method,
        "path": path,
        "query": query,
        "status": status,
        "latency_ms": round(latency, 1),
        "bytes": size,
        "client_ip": _ip(raw.get("client_ip")),
        "user_agent": ua,
        "referer": str(raw.get("referer") or "-")[:512],
        "level": _level(status, raw.get("level")),
        "message": str(raw.get("message") or _default_message(status))[:500],
        "threat": ground_truth(threat, raw.get("signature"), emulation_id) if attack else None,
    }


def event_record(raw: Dict[str, Any], threat: Dict[str, Any], emulation_id: Optional[str] = None) -> Dict[str, Any]:
    event_type = str(raw.get("event_type", "")).upper()
    if not _EVENT_TYPE.match(event_type):
        raise ValueError(f"event_type '{event_type}' must be UPPER_SNAKE_CASE")
    severity = str(raw.get("severity", "HIGH")).upper()
    if severity not in SEVERITIES:
        raise ValueError(f"severity '{severity}' is not one of {', '.join(SEVERITIES)}")
    port = raw.get("port")
    if port is not None and not 0 <= int(port) <= 65535:
        raise ValueError(f"port {port} out of range")
    payload = raw.get("payload") or {}
    if not isinstance(payload, dict) or len(json.dumps(payload, default=str)) > 8000:
        raise ValueError("payload must be an object under 8 KB")
    attack = bool(raw.get("attack", True))
    return {
        "event_type": event_type,
        "source_ip": _ip(raw.get("source_ip")),
        "destination_ip": _ip(raw.get("destination_ip")),
        "protocol": str(raw.get("protocol") or "TCP").upper()[:16],
        "port": None if port is None else int(port),
        "severity": severity,
        "signature_name": (str(raw.get("signature") or threat.get("name") or event_type))[:128],
        "payload_json": payload,
        "threat": ground_truth(threat, raw.get("signature"), emulation_id) if attack else None,
    }


def normalize(raw_records: List[Dict[str, Any]], surface: str, threat: Dict[str, Any],
              emulation_id: Optional[str] = None) -> Tuple[List[Dict[str, Any]], List[str]]:
    """Valid records plus up to 10 distinct problems (shown to analysts and fed to the agent)."""
    out: List[Dict[str, Any]] = []
    issues: List[str] = []
    expected = "event" if surface.upper() == "EVENT" else "web"
    for i, raw in enumerate(raw_records):
        try:
            if not isinstance(raw, dict):
                raise ValueError("not a record")
            if raw.get("kind") != expected:
                raise ValueError(f"record kind '{raw.get('kind')}' but this emulation's surface is {expected} "
                                 f"(use ctx.{expected})")
            out.append(event_record(raw, threat, emulation_id) if expected == "event"
                       else web_record(raw, threat, emulation_id))
        except (ValueError, TypeError) as exc:
            msg = f"record {i + 1}: {exc}"
            if len(issues) < 10 and not any(msg.split(": ", 1)[1] == x.split(": ", 1)[1] for x in issues):
                issues.append(msg)
    return out, issues
