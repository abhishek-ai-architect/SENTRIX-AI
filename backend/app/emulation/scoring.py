"""Score an emulation's output against SENTRIX's learned detections.

Runs on a private matcher (never the live one), so verification and preview runs do not
touch live threshold windows or hit counters.
"""
from __future__ import annotations

from collections import Counter
from types import SimpleNamespace
from typing import Any, Dict, List, Optional

from app.learning.matcher import PatternMatcher
from app.learning.normalize import event_fields, record_fields


async def private_matcher(factory: Any = None) -> PatternMatcher:
    """A fresh matcher loaded with every active pattern (or the caller's session factory)."""
    from app.learning.matcher import _db_loader

    version, rows = await _db_loader(factory)
    m = PatternMatcher()
    m.load(rows, version)
    return m


def score(records: List[Dict[str, Any]], surface: str, matcher: PatternMatcher, threat_key: str,
          kind: str = "ATTACK", spacing_seconds: float = 0.1) -> Dict[str, Any]:
    """Annotate ``records`` in place with ``detections`` and return the detection score."""
    is_event = surface.upper() == "EVENT"
    attack_total = attack_hit = own_hit = false_alarms = 0
    sources: Dict[str, Dict[str, Any]] = {}
    fired: Counter = Counter()
    names: Dict[str, str] = {}
    for i, r in enumerate(records):
        now = i * spacing_seconds
        if is_event:
            probe = SimpleNamespace(signature_name=r["signature_name"], payload_json=r["payload_json"],
                                    source_ip=r["source_ip"], destination_ip=r["destination_ip"])
            dets = matcher.match(event_fields(probe), source=r["source_ip"], now=now)
            src = r["source_ip"]
        else:
            dets = matcher.match(record_fields(r), source=r["client_ip"], now=now)
            src = r["client_ip"]
        r["detections"] = [d.to_dict() for d in dets]
        for d in dets:
            fired[d.pattern_id] += 1
            names[d.pattern_id] = d.name
        attack = bool(r.get("threat"))
        if not attack:
            false_alarms += 1 if dets else 0
            continue
        attack_total += 1
        own = [d for d in dets if d.threat_key == threat_key]
        attack_hit += 1 if dets else 0
        own_hit += 1 if own else 0
        s = sources.setdefault(src, {"seen": 0, "first": None})
        s["seen"] += 1
        if own and s["first"] is None:
            s["first"] = s["seen"]
    benign = len(records) - attack_total
    ttd = sorted(s["first"] for s in sources.values() if s["first"])
    if kind != "ATTACK":
        # An operational condition must stay quiet: anything flagged is a false alarm.
        quiet = sum(1 for r in records if not r.get("detections"))
        return {"kind": kind, "records": len(records), "flagged": len(records) - quiet,
                "false_alarm_rate": round((len(records) - quiet) / len(records), 3) if records else 0.0,
                "top_patterns": [{"pattern_id": p, "name": names[p], "hits": n} for p, n in fired.most_common(5)]}
    return {
        "kind": kind,
        "records": len(records),
        "attack_records": attack_total,
        "benign_records": benign,
        "detected": attack_hit,
        "detected_by_threat": own_hit,
        "recall": round(attack_hit / attack_total, 3) if attack_total else None,
        "threat_recall": round(own_hit / attack_total, 3) if attack_total else None,
        "attack_sources": len(sources),
        "detected_sources": sum(1 for s in sources.values() if s["first"]),
        "requests_to_detect": ttd[len(ttd) // 2] if ttd else None,
        "false_alarms": false_alarms,
        "false_alarm_rate": round(false_alarms / benign, 3) if benign else 0.0,
        "top_patterns": [{"pattern_id": p, "name": names[p], "hits": n} for p, n in fired.most_common(5)],
    }
