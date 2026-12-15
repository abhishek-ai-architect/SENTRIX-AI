"""When SENTRIX emails the team: per-severity defaults plus per-threat overrides.

A SOC that emails every detection trains people to ignore email, so the policy is tiered:

* ``IMMEDIATE``: one email per incident as soon as it is detected (and again if it escalates).
* ``REPEATED``: one summary email once a threat has been detected ``count`` times within
  ``window_minutes`` (lower-severity noise only matters when it keeps happening), then quiet for
  ``cooldown_minutes``.
* ``OFF``: never emailed (still visible in SENTRIX and its reports).

Threat overrides win over the severity default, except that CRITICAL incidents are always emailed
immediately while ``critical_always`` is on (the default), so an override can never silence one.
Everything here is pure, so the decision can be tested and explained ("why did I get this?").
"""
from __future__ import annotations

from copy import deepcopy
from typing import Any, Dict, List, Optional

SEVERITIES = ("CRITICAL", "HIGH", "MEDIUM", "LOW")
MODES = ("IMMEDIATE", "REPEATED", "OFF")
MODE_LABEL = {"IMMEDIATE": "email immediately", "REPEATED": "email after repeated detections", "OFF": "don't email"}

DEFAULT_RULES: Dict[str, Any] = {
    "version": 1,
    "severity": {
        "CRITICAL": {"mode": "IMMEDIATE", "count": 1, "window_minutes": 15},
        "HIGH": {"mode": "IMMEDIATE", "count": 3, "window_minutes": 30},
        "MEDIUM": {"mode": "REPEATED", "count": 5, "window_minutes": 60},
        "LOW": {"mode": "OFF", "count": 20, "window_minutes": 120},
    },
    "threats": [],
    "cooldown_minutes": 60,
    "critical_always": True,
}

MAX_THREAT_RULES = 100


def _int(v: Any, default: int, lo: int, hi: int) -> int:
    try:
        n = int(v)
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, n))


def _rule(raw: Any, fallback: Dict[str, Any]) -> Dict[str, Any]:
    raw = raw if isinstance(raw, dict) else {}
    mode = str(raw.get("mode") or fallback["mode"]).upper()
    return {
        "mode": mode if mode in MODES else fallback["mode"],
        "count": _int(raw.get("count"), fallback.get("count", 3), 2 if mode == "REPEATED" else 1, 1000),
        "window_minutes": _int(raw.get("window_minutes"), fallback.get("window_minutes", 60), 1, 7 * 24 * 60),
    }


def normalize(raw: Any) -> Dict[str, Any]:
    """Fill gaps with the defaults and clamp numbers, so stored rules are always complete and valid."""
    raw = raw if isinstance(raw, dict) else {}
    sev_raw = raw.get("severity") if isinstance(raw.get("severity"), dict) else {}
    out: Dict[str, Any] = {
        "version": 1,
        "severity": {s: _rule(sev_raw.get(s), DEFAULT_RULES["severity"][s]) for s in SEVERITIES},
        "threats": [],
        "cooldown_minutes": _int(raw.get("cooldown_minutes"), DEFAULT_RULES["cooldown_minutes"], 5, 7 * 24 * 60),
        "critical_always": bool(raw.get("critical_always", True)),
    }
    seen = set()
    for t in (raw.get("threats") or [])[:MAX_THREAT_RULES]:
        if not isinstance(t, dict):
            continue
        key = str(t.get("key") or "").strip()[:128]
        if not key or key in seen:
            continue
        seen.add(key)
        rule = _rule(t, {"mode": "IMMEDIATE", "count": 3, "window_minutes": 60})
        out["threats"].append({"key": key, "name": str(t.get("name") or key).strip()[:200], **rule})
    return out


def default_rules(alert_severities: Optional[List[str]] = None) -> Dict[str, Any]:
    """Defaults; settings saved before rules existed keep their severity choice (others become OFF)."""
    rules = deepcopy(DEFAULT_RULES)
    if alert_severities:
        for s in SEVERITIES:
            if s not in alert_severities:
                rules["severity"][s]["mode"] = "OFF"
            elif rules["severity"][s]["mode"] == "OFF":
                rules["severity"][s]["mode"] = "IMMEDIATE"
    return rules


def emailed_severities(rules: Dict[str, Any]) -> List[str]:
    return [s for s in SEVERITIES if rules["severity"][s]["mode"] != "OFF"]


def rule_for(severity: str, threat_key: Optional[str], rules: Dict[str, Any]) -> Dict[str, Any]:
    """The rule that applies to one incident, with a human explanation (shown in the email footer)."""
    sev = severity if severity in SEVERITIES else "LOW"
    base = rules["severity"][sev]
    if sev == "CRITICAL" and rules.get("critical_always", True):
        return {**base, "mode": "IMMEDIATE", "source": "severity",
                "reason": "CRITICAL incidents are always emailed immediately"}
    for t in rules.get("threats", []):
        if threat_key and t["key"] == threat_key:
            return {**t, "source": "threat", "reason": _explain(t, f"{t['name']} rule")}
    return {**base, "source": "severity", "reason": _explain(base, f"{sev} incidents")}


def _explain(rule: Dict[str, Any], who: str) -> str:
    if rule["mode"] == "IMMEDIATE":
        return f"{who}: email immediately"
    if rule["mode"] == "REPEATED":
        return f"{who}: email after {rule['count']} detections within {_window(rule['window_minutes'])}"
    return f"{who}: don't email"


def _window(minutes: int) -> str:
    if minutes % 1440 == 0:
        d = minutes // 1440
        return f"{d} day{'s' if d != 1 else ''}"
    if minutes % 60 == 0:
        h = minutes // 60
        return f"{h} hour{'s' if h != 1 else ''}"
    return f"{minutes} min"


def window_label(minutes: int) -> str:
    return _window(minutes)


def repeat_due(detections: int, rule: Dict[str, Any], last_repeat_age_min: Optional[float], cooldown_minutes: int) -> bool:
    """A REPEATED rule fires once the count is reached, then stays quiet for the cooldown (at least
    one window), so a steady stream of low-severity hits gives one email per period, not one per hit."""
    if rule["mode"] != "REPEATED" or detections < rule["count"]:
        return False
    quiet = max(cooldown_minutes, rule["window_minutes"])
    return last_repeat_age_min is None or last_repeat_age_min >= quiet
