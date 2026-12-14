"""Field normalisation shared by validation and live matching.

Attackers encode payloads (``%3Cscript%3E``, ``..%2F``, ``+UNION+SELECT``), so every field
is URL-decoded twice, '+' becomes a space and text is lower-cased before patterns run.
Patterns are therefore written once, in lower case, without encoding variants.
"""
from __future__ import annotations

import json
from typing import Any, Dict
from urllib.parse import unquote_plus

FIELDS = ("any", "path", "query", "user_agent", "message", "status", "request")


def _decode(value: str) -> str:
    out = value
    for _ in range(2):
        nxt = unquote_plus(out)
        if nxt == out:
            break
        out = nxt
    return out.lower()


def record_fields(record: Dict[str, Any]) -> Dict[str, str]:
    """Normalised match fields for a web access-log record (see app.weblogs.generator)."""
    path = _decode(str(record.get("path") or ""))
    query = _decode(str(record.get("query") or ""))
    ua = str(record.get("user_agent") or "").lower()
    message = str(record.get("message") or "").lower()
    status = str(record.get("status") or "")
    referer = _decode(str(record.get("referer") or ""))
    method = str(record.get("method") or "").lower()
    return {
        "path": path, "query": query, "user_agent": ua, "message": message, "status": status,
        # "401 post /api/auth/login": lets one regex combine outcome and endpoint
        "request": " ".join(x for x in (status, method, path) if x),
        "any": " ".join(p for p in (path + ("?" + query if query else ""), ua, message, referer) if p),
    }


def event_fields(event: Any) -> Dict[str, str]:
    """Normalised match fields for a SecurityEvent (signature, payload and addressing)."""
    payload = getattr(event, "payload_json", None) or {}
    try:
        payload_text = json.dumps(payload, default=str)
    except (TypeError, ValueError):
        payload_text = str(payload)
    message = _decode(" ".join(str(p) for p in (getattr(event, "signature_name", "") or "", payload_text)))
    path = _decode(str(payload.get("path") or "")) if isinstance(payload, dict) else ""
    # Sensors name the injected input differently (query, vector, args, param value).
    query = _decode(" ".join(str(payload.get(k) or "") for k in ("query", "vector", "args"))).strip() \
        if isinstance(payload, dict) else ""
    ua = str(payload.get("user_agent") or "").lower() if isinstance(payload, dict) else ""
    status = str(payload.get("status") or "") if isinstance(payload, dict) else ""
    src = str(getattr(event, "source_ip", "") or "")
    dst = str(getattr(event, "destination_ip", "") or "")
    method = str(payload.get("method") or "").lower() if isinstance(payload, dict) else ""
    return {
        "path": path, "query": query, "user_agent": ua, "message": message, "status": status,
        "request": " ".join(x for x in (status, method, path) if x),
        "any": " ".join(p for p in (message, src, dst) if p),
    }
