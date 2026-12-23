"""Live AI investigation: the LangGraph agents run one by one and report what they are doing.

``investigate_stream`` yields NDJSON-ready events for the incident page's investigation modal:

- ``start``    run id, model (always the one configured in Settings > AI Models), incident header
- ``step``     a pipeline stage became ``active`` or ``done`` (context, triage, knowledge, investigation,
               response, report), with a one-line detail
- ``thought``  a reasoning line, shown live under the active stage
- ``report``   the finished attack report (executive summary, narrative, attacker profile, timeline,
               indicators, hypotheses, MITRE mapping, impact, root cause, response plan, recommendations)
- ``done`` / ``error``

The findings are stored exactly like the classic ``POST /agents/investigate`` run (agent_runs + the
incident's triage, hypotheses and response plan); the report itself is also kept on the run's
``output_state.report``. Response steps stay simulated and require human approval.
"""
from __future__ import annotations

import json
import logging
import re
import time
from collections import Counter
from datetime import datetime, timezone
from typing import Any, AsyncIterator, Dict, List, Optional

from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.llm_client import LLMClient
from app.ai.workflows.investigation_agent import investigation_agent_node
from app.ai.workflows.response_agent import response_recommendation_agent_node
from app.ai.workflows.triage_agent import triage_agent_node

logger = logging.getLogger(__name__)

STEPS = [
    ("context", "Gathering the attack context"),
    ("triage", "Triage Agent: classifying the attack"),
    ("knowledge", "Searching the knowledge base"),
    ("investigate", "Investigation Agent: testing hypotheses"),
    ("response", "Response Agent: drafting the mitigation plan"),
    ("report", "Writing the incident report"),
]

REPORT_SYSTEM = (
    "You are the SENTRIX AI lead SOC analyst. Write the final incident report for a security team from "
    "the agents' findings below. Be specific: cite the attacker IP, paths, payload fragments, counts, "
    "MITRE technique and the learned detections that fired. Do not invent facts that are not in the "
    "findings. All response actions are simulated and require human approval. Respond with strict JSON "
    "with exactly these keys: executive_summary (2-3 sentences), attack_narrative (one paragraph: what "
    "the attacker did, step by step), impact (one paragraph: what is at risk and how bad it is), "
    "root_cause (one or two sentences: the weakness exploited), recommendations (4-6 short imperative "
    "strings for hardening, beyond the immediate response), confidence (0-1)."
)


def _event(type_: str, **data: Any) -> Dict[str, Any]:
    return {"type": type_, **data}


def _iso(dt: Optional[datetime]) -> Optional[str]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat()


def build_context(incident, events) -> Dict[str, Any]:
    """Everything the report needs about the attack, derived from the stored telemetry only."""
    from app.intel.geo import lookup

    ordered = sorted(events, key=lambda e: e.timestamp or e.created_at or datetime.min.replace(tzinfo=timezone.utc))
    ips = Counter(e.source_ip for e in ordered if e.source_ip)
    attacker_ip = incident.source_ip or (ips.most_common(1)[0][0] if ips else None)
    paths: Counter = Counter()
    agents: Counter = Counter()
    statuses: Counter = Counter()
    samples: List[Dict[str, Any]] = []
    detections: Dict[str, Dict[str, Any]] = {}
    records = 0
    for e in ordered:
        p = e.payload_json or {}
        records += max(1, int(p.get("aggregated_records") or 1))
        if p.get("path"):
            full = p["path"] + (f"?{p['query']}" if p.get("query") else "")
            paths[full] += 1
            if len(samples) < 6:
                samples.append({"time": _iso(e.timestamp), "method": p.get("method"), "path": full,
                                "status": p.get("status_code"), "detail": p.get("detail")})
        if p.get("user_agent"):
            agents[p["user_agent"]] += 1
        if p.get("status_code"):
            statuses[str(p["status_code"])] += 1
        for d in p.get("learned_detections") or []:
            if isinstance(d, dict) and d.get("pattern_id"):
                row = detections.setdefault(d["pattern_id"], {
                    "name": d.get("name"), "kind": d.get("kind"), "confidence": d.get("confidence"),
                    "matched": d.get("matched"), "mitre_technique": d.get("mitre_technique"), "events": 0})
                row["events"] += 1

    timeline = []
    for e in ordered[:3] + (ordered[-2:] if len(ordered) > 5 else ordered[3:]):
        p = e.payload_json or {}
        what = p.get("detail") or e.signature_name
        if p.get("path"):
            what = f"{p.get('method') or 'GET'} {p['path']} → {p.get('status_code', '?')} · {what}"
        timeline.append({"time": _iso(e.timestamp), "what": what, "severity": e.severity})

    first = ordered[0].timestamp if ordered else incident.created_at
    last = ordered[-1].timestamp if ordered else incident.updated_at
    geo = lookup(attacker_ip) if attacker_ip else None
    indicators: List[Dict[str, str]] = []
    if attacker_ip:
        indicators.append({"type": "IP address", "value": attacker_ip,
                           "note": f"Attacker source · {((geo or {}).get('reputation') or {}).get('verdict') or 'unrated'}"})
    for path, _n in paths.most_common(3):
        indicators.append({"type": "Request", "value": path[:160], "note": "Malicious request seen in the access log"})
    for ua, _n in agents.most_common(1):
        indicators.append({"type": "User agent", "value": ua[:160], "note": "Client used for the attack"})
    for d in list(detections.values())[:3]:
        if d.get("matched"):
            indicators.append({"type": "Signature", "value": str(d["matched"])[:160], "note": f"Matched by {d['name']}"})

    return {
        "attacker_ip": attacker_ip,
        "other_ips": [ip for ip, _ in ips.most_common(4) if ip != attacker_ip],
        "target": incident.destination_ip,
        "geo": geo,
        "events": len(ordered),
        "records": records,
        "first_seen": _iso(first),
        "last_seen": _iso(last),
        "duration_seconds": int((last - first).total_seconds()) if first and last else 0,
        "top_paths": [{"path": p[:200], "count": n} for p, n in paths.most_common(5)],
        "status_codes": dict(statuses.most_common(5)),
        "user_agents": [ua for ua, _ in agents.most_common(2)],
        "samples": samples,
        "learned_detections": sorted(detections.values(), key=lambda d: -d["events"])[:6],
        "timeline": timeline,
        "indicators": indicators,
    }


def _context_thoughts(incident, ctx: Dict[str, Any]) -> List[str]:
    out = [f"Reading {ctx['events']} correlated event(s) covering {ctx['records']} flagged log line(s)."]
    if ctx["attacker_ip"]:
        g = ctx.get("geo") or {}
        where = ", ".join(x for x in [g.get("city"), g.get("country")] if x)
        rep = (g.get("reputation") or {}).get("verdict")
        out.append(f"Attacker source {ctx['attacker_ip']}" + (f" ({where})" if where else "")
                   + (f", reputation: {rep}" if rep else "") + ".")
    if ctx["top_paths"]:
        out.append(f"Most hit request: {ctx['top_paths'][0]['path'][:90]} ({ctx['top_paths'][0]['count']}×).")
    for d in ctx["learned_detections"][:2]:
        out.append(f"Learned detection fired: {d['name']} on {d['events']} event(s).")
    if not ctx["learned_detections"]:
        out.append(f"Built-in rule raised it: {incident.title}.")
    return out


def _fallback_report_text(incident, ctx: Dict[str, Any], state: Dict[str, Any]) -> Dict[str, Any]:
    """Deterministic report prose, grounded in the telemetry, when no AI model answers."""
    triage = state.get("triage_result") or {}
    inv = state.get("investigation_result") or {}
    hyps = inv.get("hypotheses") or []
    technique = triage.get("mitre_technique_id") or incident.mitre_technique or "an unmapped technique"
    ip = ctx.get("attacker_ip") or "an unknown source"
    g = ctx.get("geo") or {}
    where = ", ".join(x for x in [g.get("city"), g.get("country")] if x)
    top = ctx["top_paths"][0]["path"] if ctx["top_paths"] else None
    dets = ", ".join(d["name"] for d in ctx["learned_detections"][:3])
    span = ctx.get("duration_seconds") or 0
    span_txt = f"over {span // 60} min {span % 60} s" if span >= 60 else f"over {span} s"
    summary = (f"{incident.title}: {ip}{f' ({where})' if where else ''} sent {ctx['records']} malicious request(s) "
               f"{span_txt}, mapped to MITRE {technique}. "
               + (triage.get("triage_summary") or incident.triage_summary or "")).strip()
    narrative = (f"The attack came from {ip}. It produced {ctx['events']} security event(s) against "
                 f"{incident.destination_ip or 'the web tier'}"
                 + (f", repeatedly requesting {top}" if top else "")
                 + (f". SENTRIX recognised it with learned detection(s) {dets}" if dets else "")
                 + ". " + (hyps[0].get("title", "") + "." if hyps else ""))
    sev = (incident.severity or "HIGH").upper()
    impact = {
        "CRITICAL": "Critical: a successful exploit could give the attacker code execution or full data access on the targeted service. Treat the host as potentially compromised until verified.",
        "HIGH": "High: the targeted service and the data behind it are at risk if any request succeeded. No confirmed breach yet; verify server responses and logs.",
        "MEDIUM": "Medium: the activity probes for weaknesses; it has not shown a successful exploit, but it marks the source as hostile.",
    }.get(sev, "Low: limited activity with no sign of success; keep monitoring the source.")
    root = (f"The public endpoint{f' {top.split(chr(63))[0]}' if top else ''} accepts attacker-controlled input "
            f"that matches {technique}; input validation and edge filtering did not stop it before detection.")
    recs = [
        f"Keep {ip} blocked at the edge and on the WAF for at least 30 days.",
        "Validate and parameterise all user input on the targeted endpoint; add a regression test.",
        "Enable WAF rules for this attack class in blocking mode.",
        "Review server and application logs for successful (2xx) responses to the malicious requests.",
        "Rotate credentials or secrets the targeted service can reach if any request succeeded.",
    ]
    for gap in (inv.get("identified_gaps") or [])[:1]:
        recs.append(f"Close the visibility gap: {gap}")
    return {"executive_summary": summary, "attack_narrative": narrative, "impact": impact,
            "root_cause": root, "recommendations": recs[:6],
            "confidence": triage.get("confidence_score") or (hyps[0].get("confidence") if hyps else 0.8)}


def _clean_text_report(raw: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    keys = ("executive_summary", "attack_narrative", "impact", "root_cause")
    if not all(isinstance(raw.get(k), str) and raw[k].strip() for k in keys):
        return None
    recs = raw.get("recommendations")
    if not isinstance(recs, list) or not recs:
        return None
    out = {k: raw[k].strip() for k in keys}
    # the report states once that actions need approval; drop the model's per-line reminder
    tidy = (re.sub(r"\s*\((?:this )?requires? (?:human|analyst) approval\)\.?\s*$", "", str(r).strip(), flags=re.I) for r in recs)
    out["recommendations"] = [r for r in tidy if r][:6]
    try:
        out["confidence"] = max(0.0, min(1.0, float(raw.get("confidence", 0.8))))
    except (TypeError, ValueError):
        out["confidence"] = 0.8
    return out


async def _write_report_text(incident, ctx: Dict[str, Any], state: Dict[str, Any]) -> tuple[Dict[str, Any], str]:
    """(report prose, engine) where engine is "ai" when the configured model wrote it."""
    from app.llm.runtime import resolve_runtime_config

    findings = {
        "incident": {"id": incident.id, "title": incident.title, "severity": incident.severity,
                     "category": incident.attack_category, "target": incident.destination_ip},
        "attack_context": {k: ctx[k] for k in ("attacker_ip", "geo", "events", "records", "first_seen", "last_seen",
                                               "top_paths", "status_codes", "user_agents", "learned_detections")},
        "triage": state.get("triage_result"),
        "investigation": state.get("investigation_result"),
        "response_plan": state.get("response_plan"),
        "knowledge": [c.get("title") for c in state.get("rag_context") or []],
    }
    runtime = await resolve_runtime_config()
    if not runtime.is_offline:
        text = await LLMClient.generate_response(REPORT_SYSTEM, "Agent findings (JSON):\n"
                                                 + json.dumps(findings, default=str)[:14000])
        try:
            parsed = _clean_text_report(json.loads(text))
        except Exception:
            parsed = None
        if parsed:
            return parsed, "ai"
    return _fallback_report_text(incident, ctx, state), "heuristic"


def assemble_report(incident, ctx: Dict[str, Any], state: Dict[str, Any], text: Dict[str, Any],
                    engine: str, model: str) -> Dict[str, Any]:
    triage = state.get("triage_result") or {}
    inv = state.get("investigation_result") or {}
    plan = state.get("response_plan") or {}
    return {
        "incident_id": incident.id,
        "title": incident.title,
        "severity": triage.get("severity") or incident.severity,
        "category": triage.get("attack_category") or incident.attack_category,
        "mitre_technique": triage.get("mitre_technique_id") or incident.mitre_technique,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "model": model,
        "engine": engine,
        **text,
        "attacker": {k: ctx.get(k) for k in ("attacker_ip", "other_ips", "target", "geo", "events", "records",
                                              "first_seen", "last_seen", "duration_seconds", "user_agents")},
        "top_paths": ctx["top_paths"],
        "samples": ctx["samples"],
        "timeline": ctx["timeline"],
        "indicators": ctx["indicators"],
        "learned_detections": ctx["learned_detections"],
        "hypotheses": inv.get("hypotheses") or [],
        "gaps": inv.get("identified_gaps") or [],
        "investigation_notes": inv.get("investigation_notes"),
        "citations": list({c.get("title"): {"title": c.get("title"), "document_id": c.get("document_id") or c.get("doc_id")}
                           for c in state.get("rag_context") or [] if c.get("title")}.values())[:6],
        "response": {
            "containment_steps": plan.get("containment_steps") or [],
            "eradication_steps": plan.get("eradication_steps") or [],
            "recovery_steps": plan.get("recovery_steps") or [],
            "overall_impact_assessment": plan.get("overall_impact_assessment"),
            "requires_human_approval": True,
        },
    }


async def investigate_stream(db: AsyncSession, incident_id: str) -> AsyncIterator[Dict[str, Any]]:
    from app.agents.service import AgentService

    start = time.time()
    incident, events, run, state = await AgentService.prepare_investigation(db, incident_id)
    model = state.get("model_used") or ""
    yield _event("start", run_id=run.id, model=model, steps=[{"id": i, "title": t} for i, t in STEPS],
                 incident={"id": incident.id, "title": incident.title, "severity": incident.severity})
    try:
        yield _event("step", id="context", status="active")
        ctx = build_context(incident, events)
        for line in _context_thoughts(incident, ctx):
            yield _event("thought", step="context", text=line)
        yield _event("step", id="context", status="done",
                     detail=f"{ctx['events']} events · {ctx['attacker_ip'] or 'unknown source'}")

        yield _event("step", id="triage", status="active")
        yield _event("thought", step="triage", text=f"Asking {model} to classify severity and MITRE technique…")
        state = await triage_agent_node(state)
        tri = state.get("triage_result") or {}
        if tri.get("triage_summary"):
            yield _event("thought", step="triage", text=tri["triage_summary"])
        yield _event("step", id="triage", status="done",
                     detail=" · ".join(str(x) for x in [tri.get("severity"), tri.get("mitre_technique_id"),
                                                       f"{round(float(tri.get('confidence_score') or 0) * 100)}% confidence"] if x))

        yield _event("step", id="knowledge", status="active")
        yield _event("thought", step="knowledge", text="Retrieving MITRE techniques, playbooks and learned threat research…")
        yield _event("step", id="investigate", status="active")
        state = await investigation_agent_node(state)
        cites = state.get("rag_context") or []
        titles = list(dict.fromkeys(c.get("title") for c in cites if c.get("title")))
        for title in titles[:3]:
            yield _event("thought", step="knowledge", text=f"Grounded on: {title}")
        yield _event("step", id="knowledge", status="done", detail=f"{len(cites)} source(s)")
        inv = state.get("investigation_result") or {}
        for h in (inv.get("hypotheses") or [])[:3]:
            conf = h.get("confidence")
            yield _event("thought", step="investigate",
                         text=f"Hypothesis: {h.get('title')}" + (f" ({round(float(conf) * 100)}%)" if conf is not None else ""))
        for gap in (inv.get("identified_gaps") or [])[:2]:
            yield _event("thought", step="investigate", text=f"Gap to close: {gap}")
        yield _event("step", id="investigate", status="done", detail=f"{len(inv.get('hypotheses') or [])} hypothesis(es)")

        yield _event("step", id="response", status="active")
        yield _event("thought", step="response", text="Planning containment, eradication and recovery (NIST SP 800-61r2)…")
        state = await response_recommendation_agent_node(state)
        plan = state.get("response_plan") or {}
        for s in (plan.get("containment_steps") or [])[:2]:
            yield _event("thought", step="response", text=f"Contain: {s.get('description') or s.get('action')}")
        n_steps = sum(len(plan.get(k) or []) for k in ("containment_steps", "eradication_steps", "recovery_steps"))
        yield _event("step", id="response", status="done", detail=f"{n_steps} step(s), all need your approval")

        yield _event("step", id="report", status="active")
        yield _event("thought", step="report", text="Summarising the attack, impact and root cause for the report…")
        text, engine = await _write_report_text(incident, ctx, state)
        report = assemble_report(incident, ctx, state, text, engine, model)
        yield _event("step", id="report", status="done",
                     detail="Written by the configured model" if engine == "ai" else "Written by the offline engine")

        await AgentService.persist_investigation(db, run, incident, state, start, extra_output={"report": report})
        yield _event("report", report=report, run_id=run.id,
                     duration_ms=int((time.time() - start) * 1000))
        yield _event("done", run_id=run.id)
    except Exception as exc:
        logger.exception("Live investigation failed for %s", incident_id)
        await db.rollback()
        await AgentService.fail_investigation(db, run, incident_id, start, exc)
        yield _event("error", message=f"The investigation could not finish ({exc.__class__.__name__}).")
