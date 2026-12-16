"""Generative UI for the SOC Assistant.

An answer is a list of typed blocks that the web app renders as components: short markdown text,
callouts, stat tiles, tables, step lists, charts, live incident tables, learned-attack cards,
clarifying questions (single or multiple choice, date, date range, time, free text) and action
buttons. The model chooses the blocks; facts about this SOC (incidents, attacks, counts, IPs) come
only from data blocks the server fills from the database, so numbers are never invented.

``SPEC`` is the catalogue the model is given, ``sanitize`` validates what it returned, ``resolve``
fills data blocks, ``to_markdown`` keeps a plain-text copy (history, export, old clients) and
``compose_offline`` answers without a model.
"""
from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from app.assistant import context as ctx

TEXT_LIMIT = 4000
TONES = ("info", "success", "warning", "danger")
CHARTS = ("bar", "line", "area", "pie")
METRICS = ("incidents_over_time", "incidents_by_severity", "incidents_by_threat", "top_sources")
QUESTION_KINDS = ("single", "multi", "date", "date_range", "time", "datetime", "text")
SEVERITIES = ("CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO")
STATUSES = ("NEW", "TRIAGED", "INVESTIGATING", "CONTAINED", "RESOLVED", "CLOSED", "FALSE_POSITIVE")
APP_ROUTES = ("/dashboard", "/incidents", "/events", "/reports", "/logs", "/simulator", "/knowledge", "/settings", "/assistant")

MARK = "@@BLOCKS@@"

SPEC = """\
Answer in two parts:
1. The answer as short markdown, never empty (at least one sentence). It is streamed to the analyst while you write it.
2. A line containing only @@BLOCKS@@, then one JSON object: {"blocks": [...], "follow_ups": ["2 or 3 things the analyst may ask you next, each at most 8 words, e.g. \"Show evidence for INC-2026-4096\""]}.
   Use {"blocks": [], "follow_ups": [...]} when the text is enough.

How to answer (the analyst wants the refined, to-the-point answer, not a briefing):
- First sentence = the answer: the decision, number, incident ID, cause or next action.
- At most about 60 words of text: 2 or 3 short sentences. Use bullets only for a list the analyst asked for. Write more only when the analyst asks for detail, a full report or a step-by-step procedure.
- Back the answer with the 1 to 3 facts that justify it (counts, times, source IP, the detection that fired). For log evidence add ONE evidence block; never paste raw logs, long lists or every incident.
- No preamble, no restating the question, no closing summary, no generic caveats or disclaimers: never write "requires human approval", "simulated", "consult your team", "it depends" or similar. The interface already marks response actions as needing approval.
- No headings. For a procedure (how to contain, detect, investigate...) write one sentence and put the actions in a steps block: at most 5 steps, each a short imperative title plus one short detail line.
- Never repeat in the text what a block shows (no evidence lines in the text when you add an evidence block), or one block's content in another.
- At most 2 blocks besides actions and question, and only when they show what text cannot. Add an incidents block only when the analyst asks for a list of incidents; to justify a decision about one incident, use its evidence block instead.

Blocks for part 2:
- {"type":"incidents","title":"...","filter":{"severity":["CRITICAL","HIGH"],"status":["NEW"],"threat":"THREAT_KEY","since_hours":24,"from":"YYYY-MM-DD","to":"YYYY-MM-DD","limit":5}}  live incident table (filter keys optional; keep limit at 5 or less unless asked for more)
- {"type":"evidence","incident":"INC-YYYY-NNNN","limit":3}  the incident's key log lines with the matched patterns highlighted, plus a link to the full report
- {"type":"chart","title":"...","chart":"bar|line|area|pie","metric":"incidents_over_time|incidents_by_severity|incidents_by_threat|top_sources","range":{"since_hours":168} or {"from":"YYYY-MM-DD","to":"YYYY-MM-DD"}}  only for trend or breakdown questions; the server fills the data
- {"type":"threats","title":"...","key":"optional THREAT_KEY"}  learned-attack cards (when learned, detections, when incidents occur)
- {"type":"stats","items":[{"label":"...","value":"...","hint":"optional","tone":"optional info|success|warning|danger"}]}  up to 4 values from the SOC context
- {"type":"steps","title":"...","items":[{"title":"action","detail":"one short line","tag":"optional e.g. Containment"}]}  procedures, at most 5 steps
- {"type":"table","title":"...","columns":["..."],"rows":[["..."]]}  only for a comparison the analyst asked for
- {"type":"callout","tone":"danger|warning","title":"...","text":"..."}  only for a specific, urgent risk in this SOC
- {"type":"question","id":"short_id","prompt":"clear question","kind":"single|multi|date|date_range|time|datetime|text","options":[{"label":"...","value":"...","description":"optional"}],"allow_other":true}
- {"type":"actions","items":[{"label":"...","kind":"link","value":"an app path such as /incidents/INC-2026-1234 or /reports"}]}  at most 3

Rules:
- Facts about this SOC (incident IDs, counts, IPs, times, threats) must come from the SOC context or from data blocks. Never invent them; if something is not in the context, say so in one sentence.
- When the request is ambiguous and the answer would change, ask ONE question block (text: one line) instead of guessing. Offer concrete options taken from the context. If the analyst answered a previous question, use the answer.
- Times are UTC.
"""


# ------------------------------------------------------------------------------ helpers
def _s(v: Any, n: int = 300) -> str:
    return str(v if v is not None else "").strip()[:n]


def _date(v: Any, end: bool = False) -> Optional[datetime]:
    if not isinstance(v, str) or not v.strip():
        return None
    v = v.strip().replace("Z", "+00:00")
    try:
        d = datetime.fromisoformat(v)
    except ValueError:
        return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    if end and len(v) <= 10:  # a bare date means the whole day
        d = d + timedelta(days=1) - timedelta(seconds=1)
    return d


def _range(r: Any) -> Dict[str, Any]:
    if not isinstance(r, dict):
        return {}
    out: Dict[str, Any] = {}
    try:
        if r.get("since_hours") is not None:
            out["since_hours"] = max(1.0, min(float(r["since_hours"]), 24 * 366))
    except (TypeError, ValueError):
        pass
    for k in ("from", "to"):
        if _date(r.get(k)):
            out[k] = _s(r[k], 32)
    return out


def _safe_link(v: str) -> Optional[str]:
    v = _s(v, 200)
    if v.startswith("/") and not v.startswith("//") and any(v == r or v.startswith(r + "/") or v.startswith(r + "?") for r in APP_ROUTES):
        return v
    return None


# ------------------------------------------------------------------------------ sanitize
_BOILERPLATE = re.compile(r"approv|human[- ]in|authori[sz]|\bsimulated\b|requires? (a )?human|consult (your|the) team", re.I)
_INCIDENT_ID = re.compile(r"^INC-\d{4}-\d{1,8}$")


def sanitize(payload: Any) -> Tuple[List[Dict[str, Any]], List[str]]:
    """Keep well-formed blocks only (bounded sizes, known enums, in-app links). Approval and
    "simulated" disclaimers are dropped: the interface already says response actions need approval."""
    raw = payload.get("blocks") if isinstance(payload, dict) else None
    blocks: List[Dict[str, Any]] = []
    for b in (raw if isinstance(raw, list) else [])[:12]:
        if not isinstance(b, dict):
            continue
        t = b.get("type")
        if t == "text" and _s(b.get("markdown"), TEXT_LIMIT):
            blocks.append({"type": "text", "markdown": _s(b["markdown"], TEXT_LIMIT)})
        elif t == "callout" and (b.get("text") or b.get("title")):
            if _BOILERPLATE.search(f"{b.get('title') or ''} {b.get('text') or ''}"):
                continue
            blocks.append({"type": "callout", "tone": b.get("tone") if b.get("tone") in TONES else "info",
                           "title": _s(b.get("title"), 120), "text": _s(b.get("text"), 800)})
        elif t == "stats" and isinstance(b.get("items"), list):
            items = [{"label": _s(i.get("label"), 60), "value": _s(i.get("value"), 40), "hint": _s(i.get("hint"), 80),
                      "tone": i.get("tone") if i.get("tone") in TONES else None}
                     for i in b["items"][:6] if isinstance(i, dict) and _s(i.get("label"))]
            if items:
                blocks.append({"type": "stats", "items": items})
        elif t == "steps" and isinstance(b.get("items"), list):
            items = [{"title": _s(i.get("title"), 160), "detail": _s(i.get("detail"), 600), "tag": _s(i.get("tag"), 30)}
                     for i in b["items"][:8] if isinstance(i, dict) and _s(i.get("title"))]
            if items:
                blocks.append({"type": "steps", "title": _s(b.get("title"), 120), "items": items})
        elif t == "table" and isinstance(b.get("columns"), list) and isinstance(b.get("rows"), list):
            cols = [_s(c, 40) for c in b["columns"][:8]]
            rows = [[_s(c, 200) for c in r[:len(cols)]] for r in b["rows"][:10] if isinstance(r, list)]
            if cols and rows:
                blocks.append({"type": "table", "title": _s(b.get("title"), 120), "columns": cols, "rows": rows})
        elif t == "chart" and b.get("metric") in METRICS:
            blocks.append({"type": "chart", "title": _s(b.get("title"), 120),
                           "chart": b.get("chart") if b.get("chart") in CHARTS else None,
                           "metric": b["metric"], "range": _range(b.get("range"))})
        elif t == "incidents":
            f = b.get("filter") if isinstance(b.get("filter"), dict) else {}
            clean: Dict[str, Any] = {**_range(f)}
            if isinstance(f.get("severity"), list):
                clean["severity"] = [s for s in (str(x).upper() for x in f["severity"]) if s in SEVERITIES]
            if isinstance(f.get("status"), list):
                clean["status"] = [s for s in (str(x).upper() for x in f["status"]) if s in STATUSES]
            if f.get("threat"):
                clean["threat"] = _s(f["threat"], 64)
            try:
                clean["limit"] = max(1, min(int(f.get("limit") or 5), 25))
            except (TypeError, ValueError):
                clean["limit"] = 5
            blocks.append({"type": "incidents", "title": _s(b.get("title"), 120), "filter": clean})
        elif t == "evidence":
            inc = _s(b.get("incident"), 32).upper()
            try:
                limit = max(1, min(int(b.get("limit") or 3), 5))
            except (TypeError, ValueError):
                limit = 3
            blocks.append({"type": "evidence", "incident": inc if _INCIDENT_ID.match(inc) else None, "limit": limit})
        elif t == "threats":
            blocks.append({"type": "threats", "title": _s(b.get("title"), 120), "key": _s(b.get("key"), 64) or None})
        elif t == "question" and _s(b.get("prompt")) and b.get("kind") in QUESTION_KINDS:
            opts = [{"label": _s(o.get("label"), 80), "value": _s(o.get("value") or o.get("label"), 200),
                     "description": _s(o.get("description"), 160)}
                    for o in (b.get("options") or [])[:8] if isinstance(o, dict) and _s(o.get("label"))]
            if b["kind"] in ("single", "multi") and len(opts) < 2:
                continue
            blocks.append({"type": "question", "id": re.sub(r"[^a-z0-9_]", "_", _s(b.get("id") or "q", 40).lower()) or "q",
                           "prompt": _s(b["prompt"], 300), "kind": b["kind"], "options": opts,
                           "allow_other": bool(b.get("allow_other", b["kind"] in ("single", "multi"))),
                           "placeholder": _s(b.get("placeholder"), 80)})
        elif t == "actions" and isinstance(b.get("items"), list):
            items = []
            for i in b["items"][:4]:
                if not isinstance(i, dict) or not _s(i.get("label")):
                    continue
                if i.get("kind") == "link":
                    link = _safe_link(i.get("value") or "")
                    if link:
                        items.append({"label": _s(i["label"], 60), "kind": "link", "value": link})
                elif _s(i.get("value") or i.get("label")):
                    items.append({"label": _s(i["label"], 60), "kind": "prompt", "value": _s(i.get("value") or i["label"], 300)})
            if items:
                blocks.append({"type": "actions", "items": items})
    follow = [_s(f, 160) for f in (payload.get("follow_ups") or [] if isinstance(payload, dict) else []) if _s(f)][:3]
    return blocks, follow


def split_answer(text: str) -> Tuple[str, Optional[Dict[str, Any]]]:
    """Split a streamed answer into its markdown and the JSON blocks after ``MARK``. Also accepts a
    plain JSON answer ({"blocks": ...}) or prose followed by a JSON object without the marker."""
    import json

    text = text or ""
    prose, _, tail = text.partition(MARK)
    if not tail:
        stripped = text.strip()
        if stripped.startswith("{") or stripped.lower().startswith("```json"):
            prose, tail = "", stripped
        else:
            m = re.search(r"(```(?:json)?\s*)?\{\s*\"(blocks|follow_ups)\"", text)
            if m:
                prose, tail = text[:m.start()], text[m.start():]
    payload: Optional[Dict[str, Any]] = None
    if tail.strip():
        raw = tail.strip()
        raw = re.sub(r"^```(?:json)?\s*|\s*```\s*$", "", raw)
        start, end = raw.find("{"), raw.rfind("}")
        if start != -1 and end > start:
            try:
                data = json.loads(raw[start:end + 1])
                payload = data if isinstance(data, dict) else None
            except ValueError:
                payload = None
    prose = re.sub(r"\s*```\s*$", "", prose).strip()
    return prose, payload


# ------------------------------------------------------------------------------ resolve
async def resolve(db, blocks: List[Dict[str, Any]], default_incident: Optional[str] = None) -> List[Dict[str, Any]]:
    """Fill data blocks with live rows from the database (in place)."""
    for b in blocks:
        try:
            if b["type"] == "evidence":
                inc = b.get("incident") or default_incident
                found = await ctx.evidence(db, inc, b.get("limit", 3)) if inc else None
                if found:
                    b.update(found)
                else:
                    b["error"] = "No log evidence recorded for this incident yet" if inc else "No incident to show evidence for"
                continue
            if b["type"] == "chart":
                r = b.get("range") or {}
                start, end = ctx.window(r.get("since_hours"), _date(r.get("from")), _date(r.get("to"), end=True))
                b["window"] = {"from": start.isoformat(), "to": end.isoformat()}
                if b["metric"] == "incidents_over_time":
                    series = await ctx.incident_series(db, start, end)
                    b.update(chart=b.get("chart") or "area", data=series["points"], series=["CRITICAL", "HIGH", "MEDIUM", "LOW"],
                             bucket_seconds=series["bucket_seconds"], total=series["total"])
                elif b["metric"] == "incidents_by_severity":
                    b.update(chart=b.get("chart") or "pie", data=await ctx.severity_breakdown(db, start, end))
                elif b["metric"] == "incidents_by_threat":
                    b.update(chart=b.get("chart") or "bar", data=await ctx.threat_breakdown(db, start, end))
                else:
                    b.update(chart=b.get("chart") or "bar", data=await ctx.top_sources(db, start, end))
            elif b["type"] == "incidents":
                f = b["filter"]
                start = end = None
                if f.get("since_hours") or f.get("from") or f.get("to"):
                    start, end = ctx.window(f.get("since_hours"), _date(f.get("from")), _date(f.get("to"), end=True))
                b["rows"] = await ctx.incidents(db, date_from=start, date_to=end, severity=f.get("severity") or None,
                                                status=f.get("status") or None, threat=f.get("threat"), limit=f.get("limit", 10))
            elif b["type"] == "threats":
                b["items"] = await ctx.learned_threats(db, key=b.get("key"))
        except Exception as exc:  # a data block that fails becomes a notice, the answer still renders
            b["error"] = f"Could not load this data ({exc.__class__.__name__})"
    return blocks


# ------------------------------------------------------------------------------ markdown copy
def to_markdown(blocks: List[Dict[str, Any]], follow_ups: Optional[List[str]] = None) -> str:
    out: List[str] = []
    for b in blocks:
        t = b["type"]
        if t == "text":
            out.append(b["markdown"])
        elif t == "callout":
            out.append(f"> **{b.get('title') or b['tone'].title()}**: {b.get('text', '')}")
        elif t == "stats":
            out.append(" · ".join(f"**{i['label']}**: {i['value']}" for i in b["items"]))
        elif t == "steps":
            out.append((f"**{b['title']}**\n" if b.get("title") else "") +
                       "\n".join(f"{n}. **{i['title']}**{' — ' + i['detail'] if i.get('detail') else ''}" for n, i in enumerate(b["items"], 1)))
        elif t == "table":
            out.append((f"**{b['title']}**\n\n" if b.get("title") else "") + "| " + " | ".join(b["columns"]) + " |\n|" +
                       "---|" * len(b["columns"]) + "\n" + "\n".join("| " + " | ".join(r) + " |" for r in b["rows"]))
        elif t == "incidents":
            rows = b.get("rows") or []
            out.append(f"**{b.get('title') or 'Incidents'}**\n" + ("\n".join(
                f"- {r['id']} · {r['severity']} · {r['status']} · {r['title']} · last seen {str(r['last_seen'])[:16]} UTC" for r in rows)
                or "No incidents match."))
        elif t == "threats":
            items = b.get("items") or []
            out.append(f"**{b.get('title') or 'Learned attacks'}**\n" + ("\n".join(
                f"- {i['name']} ({i['mitre'] or 'n/a'}): learned {str(i['learned_at'])[:10]}, {i['incidents']} incidents" for i in items)
                or "No learned attacks yet."))
        elif t == "evidence":
            lines = b.get("lines") or []
            out.append(f"**Evidence {b.get('incident') or ''}**\n" + ("\n".join(f"- `{l['line'][:160]}`" for l in lines) or "No log lines.")
                       + (f"\n({b['total']} log lines in the report)" if b.get("total") else ""))
        elif t == "chart":
            out.append(f"[Chart: {b.get('title') or b['metric'].replace('_', ' ')}]")
        elif t == "question":
            opts = ", ".join(o["label"] for o in b.get("options") or [])
            out.append(f"**{b['prompt']}**" + (f" ({opts})" if opts else ""))
        elif t == "actions":
            out.append(" · ".join(i["label"] for i in b["items"]))
    if follow_ups:
        out.append("Next: " + " · ".join(follow_ups))
    return "\n\n".join(x for x in out if x)


def with_follow_ups(blocks: List[Dict[str, Any]], follow_ups: List[str]) -> List[Dict[str, Any]]:
    if follow_ups and not any(b["type"] == "question" for b in blocks):
        blocks.append({"type": "actions", "items": [{"label": f, "kind": "prompt", "value": f} for f in follow_ups[:3]]})
    return blocks


# ------------------------------------------------------------------------------ offline composer
_INCIDENT_WORDS = re.compile(r"\b(incident|incidents|alert|alerts|detected|detection|attack(?:s|ed)?|latest|recent|last|today|happen|occur|status|overview|summary|going on)\b")
_THREAT_WORDS = re.compile(r"\b(learn|learned|learnt|new attack|new threat|threats?|know|knowledge|emulat|simulat)\w*")
_VAGUE_ACTION = re.compile(r"^\s*(block|isolate|contain|investigate|fix|stop|handle|remediate)\b.{0,25}\b(it|this|that|them)\b", re.I)
_CHART_WORDS = re.compile(r"\b(chart|graph|plot|trend|over time|timeline|breakdown|distribution|by severity|by threat|per (day|hour))\b")
_RANGE_WORDS = re.compile(r"\b(last|past)\s+(\d+)\s*(hour|hours|h|day|days|d|week|weeks)\b")


def _hours_in(text: str) -> Optional[float]:
    m = _RANGE_WORDS.search(text)
    if m:
        n, unit = float(m.group(2)), m.group(3)
        return n * (1 if unit.startswith("h") else 24 if unit.startswith("d") else 168)
    if "today" in text or "24 hours" in text:
        return 24
    if "this week" in text or "week" in text:
        return 168
    if "month" in text:
        return 720
    return None


def compose_offline(question: str, overview: Dict[str, Any], rag_hits: List[Dict[str, Any]],
                    answers: Optional[Dict[str, Any]] = None, has_incident_context: bool = False) -> Dict[str, Any]:
    """A useful structured answer without a model: live data for status questions, a choice when the
    request is ambiguous, and the best-matching knowledge for how-to questions."""
    q = question.lower()
    recent = overview.get("recent_incidents") or []
    threats = overview.get("learned_threats") or []
    answers = answers or {}
    rng: Dict[str, Any] = {}
    for v in answers.values():
        if isinstance(v, dict) and (v.get("from") or v.get("to")):
            rng = {k: v[k] for k in ("from", "to") if v.get(k)}
    hours = _hours_in(q)
    if hours and not rng:
        rng = {"since_hours": hours}

    if _VAGUE_ACTION.search(question) and not has_incident_context and not answers:
        if recent:
            return {"blocks": [
                {"type": "text", "markdown": "Which incident do you mean? Pick one and I'll lay out the response plan."},
                {"type": "question", "id": "incident", "prompt": "Which incident should I work on?", "kind": "single",
                 "options": [{"label": f"{i['id']} · {i['severity']}", "value": i["id"], "description": i["title"][:120]} for i in recent[:5]]},
            ], "follow_ups": []}

    named = re.search(r"\bINC-\d{4}-\d{1,8}\b", question, re.I)
    if named and not re.search(r"\bhow (do|to|can|should)\b", q):
        inc_id = named.group(0).upper()
        inc = next((i for i in recent if i["id"] == inc_id), None)
        text = (f"**{inc_id}**: {inc['severity']} {inc.get('threat') or inc['title']}, {inc['events']} events, "
                f"last seen {str(inc['last_seen'])[:16].replace('T', ' ')} UTC ({inc['status']}). Key evidence:") if inc else \
            f"Key evidence for **{inc_id}**:"
        return {"blocks": [{"type": "text", "markdown": text},
                           {"type": "evidence", "incident": inc_id, "limit": 3},
                           {"type": "actions", "items": [{"label": f"Open {inc_id}", "kind": "link", "value": f"/incidents/{inc_id}"}]}],
                "follow_ups": [f"How do I contain {inc_id}?"]}

    learned_intent = re.search(r"\b(learn\w*|know|knowledge|new (attack|threat)s?)\b", q)
    wants_chart = bool(_CHART_WORDS.search(q))
    if _INCIDENT_WORDS.search(q) and not learned_intent and not re.search(r"\bhow (do|to|can|should)\b", q):
        if ("different date range" in q or "date range" in q) and not rng:
            return {"blocks": [{"type": "text", "markdown": "Which dates should I cover?"},
                               {"type": "question", "id": "range", "prompt": "Which dates should I cover?", "kind": "date_range", "options": []}],
                    "follow_ups": []}
        latest = recent[0] if recent else None
        if not latest:
            return {"blocks": [{"type": "text", "markdown": "No incidents have been detected yet."}],
                    "follow_ups": ["Which attacks has SENTRIX learned?"]}
        seen = str(latest["last_seen"])[:16].replace("T", " ")
        blocks: List[Dict[str, Any]] = [{"type": "text", "markdown": (
            f"Latest: **{latest['id']}**, {latest['severity']} {latest.get('threat') or latest['title']}, "
            f"{latest['events']} events, last seen **{seen} UTC** ({latest['status']}). "
            f"{overview['open_incidents']} incidents are open, {overview['incidents_last_24h']} new in the last 24 h.")}]
        if wants_chart:
            blocks.append({"type": "chart", "title": "Incidents over time", "chart": "area", "metric": "incidents_over_time",
                           "range": rng or {"since_hours": 168}})
        blocks.append({"type": "incidents", "title": "Latest incidents", "filter": {**rng, "limit": 5}})
        blocks.append({"type": "actions", "items": [
            {"label": f"Open {latest['id']}", "kind": "link", "value": f"/incidents/{latest['id']}"},
            {"label": "Attack reports", "kind": "link", "value": "/reports"}]})
        return {"blocks": blocks, "follow_ups": [f"Show the evidence for {latest['id']}", "What should I do about the latest incident?"]}

    if _THREAT_WORDS.search(q):
        learned = [t for t in threats if t.get("source") == "LEARNED"]
        blocks = [{"type": "text", "markdown": (
            f"SENTRIX has learned **{len(learned)}** attack technique{'s' if len(learned) != 1 else ''}: "
            + ", ".join(t["name"] for t in learned[:5]) + ("…" if len(learned) > 5 else "") + ".") if learned else
            "SENTRIX has not learned any attacks yet. Train a knowledge document to teach it one."}]
        if threats:
            blocks.append({"type": "threats", "title": "Learned attacks", "key": None})
        if wants_chart:
            blocks.append({"type": "chart", "title": "Incidents by threat", "chart": "bar", "metric": "incidents_by_threat",
                           "range": rng or {"since_hours": 720}})
        return {"blocks": blocks, "follow_ups": ["Show the latest incidents", "When do these attacks usually happen?"]}

    if rag_hits:
        lines = []
        for h in rag_hits[:2]:
            text = re.sub(r"\s+", " ", h.get("text") or "").strip()
            cut = text[:240].rsplit(" ", 1)[0] if len(text) > 240 else text
            lines.append(f"- **{h.get('title')}**: {cut}{'…' if len(text) > 240 else ''}")
        return {"blocks": [{"type": "text", "markdown": "From your knowledge base:\n\n" + "\n".join(lines)}],
                "follow_ups": ["Show the latest incidents", "Which attacks has SENTRIX learned?"]}
    return {"blocks": [{"type": "text", "markdown": "Ask about the latest incidents, the attacks SENTRIX learned, or how to respond to one."},
                       {"type": "actions", "items": [
                           {"label": "Latest incidents", "kind": "prompt", "value": "Show the latest detected incidents"},
                           {"label": "Learned attacks", "kind": "prompt", "value": "Which attacks has SENTRIX learned?"},
                           {"label": "Containment steps", "kind": "prompt", "value": "How do I contain the latest incident?"}]}],
            "follow_ups": []}
