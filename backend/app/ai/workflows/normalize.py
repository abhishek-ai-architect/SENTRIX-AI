"""Make agent outputs schema-valid whatever shape the configured model answers in.

Models follow the requested schema loosely: confidence as {"overall": 0.86} or "86%", the technique
under mitre_attack.technique_id, hypotheses nested under incident_summary, plans keyed
containment_recommendations, and so on. These functions map common variants onto the schemas in
AGENTS.md section 2, and fill anything still missing from the incident's own facts (attacker IP,
target, requested path, technique), so the incident page and the reports never show an empty plan or
a hypothesis about a different attack. Every response step requires human approval.
"""
from __future__ import annotations

import re
from collections import Counter
from typing import Any, Dict, Iterable, List, Optional

SEVERITIES = ("CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO")

TRIAGE_SCHEMA = (
    'Return exactly this JSON shape: {"severity": "CRITICAL|HIGH|MEDIUM|LOW|INFO", "attack_category": '
    '"INITIAL_ACCESS|EXECUTION|CREDENTIAL_ACCESS|DISCOVERY|...", "mitre_technique_id": "T1190", '
    '"confidence_score": 0.0-1.0, "triage_summary": "2-3 sentences citing the source IP, target and evidence", '
    '"escalate_to_incident": true}'
)
INVESTIGATION_SCHEMA = (
    'Return exactly this JSON shape: {"hypotheses": [{"rank": 1, "title": "...", "confidence": 0.0-1.0, '
    '"supporting_evidence": ["..."], "contradictory_evidence": ["..."]}] (2-3 competing hypotheses, most likely '
    'first), "rag_citations": [{"document_id": "...", "title": "...", "relevance_score": 0.0-1.0}], '
    '"investigation_notes": "one paragraph", "identified_gaps": ["..."]}'
)
RESPONSE_SCHEMA = (
    'Return exactly this JSON shape: {"containment_steps": [STEP], "eradication_steps": [STEP], '
    '"recovery_steps": [STEP], "overall_impact_assessment": "one sentence"} where STEP is {"step": 1, '
    '"action": "UPPER_SNAKE_CASE e.g. SIMULATED_FIREWALL_BLOCK", "target": "the concrete IP, host, path or '
    'account", "description": "what to do", "risk_level": "LOW|MEDIUM|HIGH", "requires_human_approval": true}. '
    "Give 1-3 steps per phase, targeted at this incident's real attacker, host and endpoint."
)


# ------------------------------------------------------------------ helpers
def _num(value: Any) -> Optional[float]:
    """0.86, "0.86", "86%", 86, {"overall": 0.86}, {"score": 86} -> 0.86."""
    if isinstance(value, dict):
        for k in ("overall", "score", "value", "confidence", "confidence_score"):
            if k in value:
                return _num(value[k])
        return None
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        v = float(value)
    else:
        m = re.search(r"-?\d+(?:\.\d+)?", str(value))
        if not m:
            word = str(value).strip().lower()
            return {"very high": 0.95, "high": 0.85, "medium": 0.6, "moderate": 0.6, "low": 0.3}.get(word)
        v = float(m.group())
        if "%" in str(value):
            v /= 100
    if v > 1:
        v /= 100
    return max(0.0, min(1.0, v))


def _first(d: Dict[str, Any], *keys: str) -> Any:
    for k in keys:
        if isinstance(d, dict) and d.get(k) not in (None, "", [], {}):
            return d[k]
    return None


def _text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, dict):
        return _text(_first(value, "title", "hypothesis", "statement", "description", "summary", "text", "name", "gap"))
    if isinstance(value, (list, tuple)):
        return "; ".join(t for t in (_text(v) for v in value) if t)
    return str(value)


def _texts(value: Any) -> List[str]:
    if value is None:
        return []
    if isinstance(value, str):
        return [value.strip()] if value.strip() else []
    if isinstance(value, dict):
        return [t for t in (_text(v) for v in value.values()) if t]
    return [t for t in (_text(v) for v in value) if t]


def _find_list(raw: Any, keys: Iterable[str], depth: int = 0) -> Optional[list]:
    """The first non-empty list under any of ``keys``, searching nested dicts (two levels)."""
    if not isinstance(raw, dict) or depth > 2:
        return None
    for k in keys:
        if isinstance(raw.get(k), list) and raw[k]:
            return raw[k]
    for v in raw.values():
        if isinstance(v, dict):
            found = _find_list(v, keys, depth + 1)
            if found:
                return found
    return None


def facts(state: Dict[str, Any]) -> Dict[str, Any]:
    """Attacker, target and requests from the state's events (used for grounded fallbacks and prompts)."""
    events = state.get("events") or []
    ips = Counter(e.get("source_ip") for e in events if e.get("source_ip"))
    paths = Counter()
    agents = Counter()
    host = None
    for e in events:
        p = e.get("payload") or {}
        if p.get("path"):
            paths[p["path"] + (f"?{p['query']}" if p.get("query") else "")] += 1
        if p.get("user_agent"):
            agents[p["user_agent"]] += 1
        host = host or p.get("host")
    tri = state.get("triage_result") or {}
    dets = state.get("learned_detections") or []
    return {
        "attacker_ip": ips.most_common(1)[0][0] if ips else None,
        "target": next((e.get("destination_ip") for e in events if e.get("destination_ip")), None),
        "host": host,
        "endpoint": (paths.most_common(1)[0][0].split("?")[0] if paths else None),
        "top_requests": [p for p, _ in paths.most_common(3)],
        "user_agent": agents.most_common(1)[0][0] if agents else None,
        "technique": tri.get("mitre_technique_id") or next((d.get("mitre_technique") for d in dets if d.get("mitre_technique")), None),
        "category": tri.get("attack_category"),
        "title": state.get("incident_title") or "the incident",
        "detections": [d.get("name") for d in dets if d.get("name")][:3],
        "events": len(events),
    }


def facts_block(state: Dict[str, Any]) -> str:
    f = facts(state)
    lines = [f"- {k.replace('_', ' ')}: {v}" for k, v in f.items() if v not in (None, [], "")]
    return "Incident facts (use these exact values as targets):\n" + "\n".join(lines) + "\n\n"


# ------------------------------------------------------------------ triage
def normalize_triage(raw: Any, state: Dict[str, Any]) -> Dict[str, Any]:
    raw = raw if isinstance(raw, dict) else {}
    f = facts(state)
    sev = str(_first(raw, "severity", "severity_level", "priority") or "").upper()
    if isinstance(raw.get("severity"), dict):
        sev = str(_first(raw["severity"], "level", "value", "severity") or "").upper()
    mitre = raw.get("mitre_attack") or raw.get("mitre") or {}
    technique = _first(raw, "mitre_technique_id", "technique_id", "mitre_technique")
    if not technique and isinstance(mitre, dict):
        technique = _first(mitre, "technique_id", "id", "technique")
    if isinstance(mitre, list) and mitre and not technique:
        technique = _first(mitre[0], "technique_id", "id") if isinstance(mitre[0], dict) else mitre[0]
    m = re.search(r"T\d{4}(?:\.\d{3})?", str(technique or ""))
    category = _first(raw, "attack_category", "category", "tactic")
    if not category and isinstance(mitre, dict):
        category = _first(mitre, "tactic", "tactic_name")
    summary = _text(_first(raw, "triage_summary", "summary", "assessment", "analysis"))
    conf = _num(_first(raw, "confidence_score", "confidence"))
    return {
        "severity": sev if sev in SEVERITIES else "HIGH",
        "attack_category": str(category or f.get("category") or "SUSPICIOUS_ACTIVITY").upper().replace(" ", "_").replace("-", "_"),
        "mitre_technique_id": m.group() if m else (f.get("technique") or None),
        "confidence_score": conf if conf is not None else 0.8,
        "triage_summary": summary or (
            f"{f['title']}: {f['events']} correlated event(s)"
            + (f" from {f['attacker_ip']}" if f["attacker_ip"] else "")
            + (f" against {f['endpoint']}" if f["endpoint"] else "")
            + (f"; detections: {', '.join(f['detections'])}" if f["detections"] else "") + "."),
        "escalate_to_incident": bool(raw.get("escalate_to_incident", True)),
        **({"false_positive_likelihood": raw["false_positive_likelihood"]} if raw.get("false_positive_likelihood") else {}),
        **({"recommended_next_actions": _texts(raw["recommended_next_actions"])[:6]} if raw.get("recommended_next_actions") else {}),
    }


# ------------------------------------------------------------------ investigation
def _hypothesis(h: Any, rank: int) -> Optional[Dict[str, Any]]:
    if isinstance(h, str):
        return {"rank": rank, "title": h.strip(), "confidence": None, "supporting_evidence": [], "contradictory_evidence": []}
    if not isinstance(h, dict):
        return None
    title = _text(_first(h, "title", "hypothesis", "statement", "name", "description", "summary"))
    if not title:
        return None
    return {
        "rank": rank,
        "title": title,
        "confidence": _num(_first(h, "confidence", "confidence_score", "likelihood", "probability")),
        "supporting_evidence": _texts(_first(h, "supporting_evidence", "evidence", "evidence_for", "supporting"))[:6],
        "contradictory_evidence": _texts(_first(h, "contradictory_evidence", "evidence_against", "contradicting_evidence", "counter_evidence"))[:4],
    }


def grounded_hypotheses(state: Dict[str, Any]) -> List[Dict[str, Any]]:
    f = facts(state)
    who = f["attacker_ip"] or "the source"
    where = f["endpoint"] or f["host"] or f["target"] or "the targeted service"
    attack = f["title"].split(" from ")[0]
    ev = [f"{f['events']} correlated event(s) from {who}"]
    if f["detections"]:
        ev.append("Detections fired: " + ", ".join(f["detections"]))
    if f["top_requests"]:
        ev.append("Requests: " + "; ".join(f["top_requests"][:2]))
    if f["user_agent"]:
        ev.append(f"Client: {f['user_agent']}")
    return [
        {"rank": 1, "title": f"{attack} attempts by {who} against {where}", "confidence": 0.85,
         "supporting_evidence": ev, "contradictory_evidence": []},
        {"rank": 2, "title": f"Authorised security testing of {where}", "confidence": 0.1,
         "supporting_evidence": ["Automated, repetitive request pattern"],
         "contradictory_evidence": ["No change ticket or scanner allow-list entry for this source"]},
    ]


def normalize_investigation(raw: Any, state: Dict[str, Any]) -> Dict[str, Any]:
    raw = raw if isinstance(raw, dict) else {}
    found = _find_list(raw, ("hypotheses", "competing_hypotheses", "primary_hypotheses", "ranked_hypotheses")) or []
    hyps = [h for h in (_hypothesis(x, i + 1) for i, x in enumerate(found)) if h][:4]
    if not hyps:
        hyps = grounded_hypotheses(state)
    gaps = _texts(_find_list(raw, ("identified_gaps", "gaps", "assumptions_and_gaps", "investigation_gaps", "open_questions")))
    notes = _text(_first(raw, "investigation_notes", "notes", "summary", "analysis"))
    cites = raw.get("rag_citations") if isinstance(raw.get("rag_citations"), list) else []
    if not gaps:
        gaps = [w.get("text") or w.get("check") for w in state.get("watchlist") or [] if isinstance(w, dict)]
        gaps = [g for g in gaps if g][:3]
    return {"hypotheses": hyps, "rag_citations": cites, "investigation_notes": notes or hyps[0]["title"] + ".",
            "identified_gaps": gaps[:5]}


# ------------------------------------------------------------------ response plan
_PHASE_KEYS = {
    "containment_steps": ("containment_steps", "containment", "containment_recommendations", "containment_actions"),
    "eradication_steps": ("eradication_steps", "eradication", "eradication_recommendations", "eradication_actions"),
    "recovery_steps": ("recovery_steps", "recovery", "recovery_recommendations", "recovery_actions"),
}


def _step(s: Any) -> Optional[Dict[str, Any]]:
    if isinstance(s, str):
        s = {"description": s}
    if not isinstance(s, dict):
        return None
    desc = _text(_first(s, "description", "details", "recommendation", "rationale", "steps", "summary"))
    action = _text(_first(s, "action", "action_type", "title", "name"))
    if not desc and not action:
        return None
    if action and (" " in action or not action.isupper()):
        desc = desc or action
        action = re.sub(r"[^A-Z0-9]+", "_", action.upper()).strip("_")[:48]
    risk = str(_first(s, "risk_level", "risk", "impact") or "LOW").upper()
    return {"action": action or "MANUAL_REVIEW", "target": _text(_first(s, "target", "asset", "scope", "system")) or None,
            "description": desc or action.replace("_", " ").capitalize(),
            "risk_level": risk if risk in ("LOW", "MEDIUM", "HIGH") else "MEDIUM", "requires_human_approval": True}


def grounded_plan(state: Dict[str, Any]) -> Dict[str, List[Dict[str, Any]]]:
    f = facts(state)
    ip, host = f["attacker_ip"], f["host"] or f["target"] or "the targeted host"
    endpoint = f["endpoint"] or "the targeted endpoint"
    web = bool(f["endpoint"])
    return {
        "containment_steps": [
            {"action": "SIMULATED_FIREWALL_BLOCK", "target": ip or "attacker source",
             "description": f"Block {ip or 'the attacking source'} at the edge firewall and WAF (simulated rule update).", "risk_level": "LOW"},
        ] + ([{"action": "ENABLE_WAF_RULE", "target": endpoint,
               "description": f"Switch the WAF rules for this attack class to blocking mode on {endpoint}.", "risk_level": "LOW"}] if web else []),
        "eradication_steps": [
            {"action": "FIX_VULNERABLE_CODE" if web else "REMOVE_ATTACKER_ACCESS", "target": endpoint if web else host,
             "description": (f"Validate and parameterise all input handled by {endpoint}; add a regression test for the payloads seen."
                             if web else f"Remove any access, sessions or artefacts the attacker created on {host}."), "risk_level": "MEDIUM"},
        ],
        "recovery_steps": [
            {"action": "VERIFY_INTEGRITY", "target": host,
             "description": f"Review {host} logs for successful (2xx) responses to the malicious requests and verify data integrity before closing.",
             "risk_level": "LOW"},
        ],
    }


def normalize_plan(raw: Any, state: Dict[str, Any]) -> Dict[str, Any]:
    raw = raw if isinstance(raw, dict) else {}
    fallback = grounded_plan(state)
    plan: Dict[str, Any] = {}
    n = 0
    for phase, keys in _PHASE_KEYS.items():
        steps = [s for s in (_step(x) for x in (_find_list(raw, keys) or [])) if s][:4]
        if not steps:
            steps = [{**s, "requires_human_approval": True} for s in fallback[phase]]
        for s in steps:
            n += 1
            s["step"] = n
        plan[phase] = steps
    plan["overall_impact_assessment"] = _text(_first(raw, "overall_impact_assessment", "impact_assessment", "overall_impact", "impact")) or (
        "Containment blocks only the attacking source; no production service is taken offline.")
    return plan
