"""The Threat Emulation Lab's AI agents.

* ``discover_threats``  - Threat Analyst: which attacks does a document describe, how attackers
                          carry them out and what they look like in telemetry.
* ``write_emulation``   - Emulation Engineer: writes ``generate(ctx)`` for a threat (also used to
                          fix a failed attempt from verifier feedback).
* ``rewrite_emulation`` - the same engineer applying an administrator's short instruction; the
                          threat profile, detections, current code and last results are added
                          automatically, so the administrator never has to restate the context.
* ``refine_detections`` - Detection Engineer: new patterns for attack records the learned
                          detections miss (validated like every other pattern, then live).
* ``judge``             - reviewer scoring how faithfully the output represents the threat.
* ``offline_emulation`` - deterministic template when no AI model is available.

Every agent returns strict JSON, parsed and validated here; nothing an agent says is trusted
until the verifier has run it.
"""
from __future__ import annotations

import json
import logging
import re
from typing import Any, Dict, List, Optional, Tuple

from app.emulation.sandbox.sdk import SDK_REFERENCE
from app.learning.extractor import SEVERITIES, PatternDraft
from app.learning.normalize import FIELDS
from app.threats.catalog import Catalog, make_key

logger = logging.getLogger("sentrix.emulation")

MAX_DOC_CHARS = 12000
TACTICS = ("RECONNAISSANCE", "RESOURCE_DEVELOPMENT", "INITIAL_ACCESS", "EXECUTION", "PERSISTENCE",
           "PRIVILEGE_ESCALATION", "DEFENSE_EVASION", "CREDENTIAL_ACCESS", "DISCOVERY", "LATERAL_MOVEMENT",
           "COLLECTION", "COMMAND_AND_CONTROL", "EXFILTRATION", "IMPACT")
_MITRE = re.compile(r"^T\d{4}(?:\.\d{3})?$")
_EVENT_TYPE = re.compile(r"^[A-Z][A-Z0-9_]{1,31}$")
_NESTED_QUANTIFIER = re.compile(r"\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*[+*{]")


class AgentError(Exception):
    def __init__(self, message: str, kind: str = "AGENT_ERROR"):
        super().__init__(message)
        self.kind = kind


async def _json_call(runtime, system: str, user: str, max_tokens: int = 3000,
                     temperature: float = 0.2) -> Dict[str, Any]:
    from app.ai.llm_client import LLMClient
    from app.llm.runtime import LLMCallError, breaker_open, complete, record_failure

    if runtime is None:
        raise AgentError("no AI model configured", "OFFLINE")
    if breaker_open(runtime):
        raise AgentError("AI model temporarily unavailable (circuit breaker open)", "BREAKER_OPEN")
    messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
    error: Optional[AgentError] = None
    # Two attempts: free / small models often stop mid-object at the token limit or wrap the JSON
    # in prose. The retry asks for one compact object and allows more tokens.
    budget = max_tokens
    for attempt in range(2):
        try:
            content, usage = await complete(runtime, messages, temperature=temperature, max_tokens=budget,
                                            json_mode=True, num_retries=1)
        except LLMCallError as exc:
            record_failure(runtime, exc.kind)
            raise AgentError(str(exc), exc.kind) from exc
        raw = LLMClient.extract_json(content)
        try:
            if not raw:
                raise AgentError("the model returned no JSON object" + (
                " (reply cut off?)" if content else " (it spent its token budget reasoning)"
                if usage.get("reasoning_only") else " (empty reply)"), "BAD_OUTPUT")
            try:
                data = json.loads(raw)
            except json.JSONDecodeError as exc:
                raise AgentError(f"the model returned invalid JSON ({exc.msg})", "BAD_OUTPUT") from exc
            if not isinstance(data, dict):
                raise AgentError("the model returned JSON that is not an object", "BAD_OUTPUT")
            return data
        except AgentError as exc:
            error = exc
            # Reasoning models can use the whole budget thinking: give the retry far more room.
            budget = int(max_tokens * (3 if usage.get("reasoning_only") else 1.5))
            logger.info("Agent output unusable (attempt %d): %s", attempt + 1, exc)
            messages = messages[:2] + [{"role": "user", "content": (
                "Your previous reply was not one complete JSON object. Reply again with ONLY the JSON object, "
                "compact (no markdown, no commentary), keeping every string short.")}]
    raise error  # type: ignore[misc]


def agent_label(runtime) -> str:
    return getattr(runtime, "label", None) or "offline"


# ------------------------------------------------------------------------------ discovery
def _discovery_prompt(catalog: Catalog) -> str:
    known = "\n".join(f"- {c.key}: {c.label} ({c.mitre or 'n/a'}, event {c.event_type})"
                      for c in catalog.concepts if c.kind == "ATTACK")
    event_types = sorted({c.event_type for c in catalog.concepts})
    return (
        "You are a senior threat-intelligence analyst. Read the document and identify the attack "
        "techniques it describes in enough detail to detect them and to emulate the telemetry they "
        "produce in a training lab. Return JSON:\n"
        '{"threats":[{"name":"short name","existing_key":"KEY of a known threat if it is the same technique, else null",'
        '"category":"ATT&CK tactic in UPPER_SNAKE_CASE","mitre_technique":"T1234 or T1234.001 or null",'
        '"severity":"CRITICAL|HIGH|MEDIUM|LOW","event_type":"UPPER_SNAKE_CASE security event type",'
        '"surfaces":["WEB" if it shows in a web application\'s HTTP access logs, "EVENT" if it shows in host or network sensor telemetry],'
        '"description":"two sentences: what it is and why it matters",'
        '"procedure":["how attackers carry it out, step by step (3 to 6 steps)"],'
        '"observables":{"web":{"methods":[],"paths":[],"query_examples":[],"status_codes":[],"user_agents":[],"rate":"","notes":""},'
        '"event":{"event_types":[],"protocols":[],"ports":[],"signature_examples":[],"payload_fields":{},"notes":""}},'
        '"triggers":["lower-case regex matching how documents name this attack, e.g. \\\\bssrf\\\\b|server[\\\\s-]+side request forgery"],'
        '"evidence":["exact sentences from the document"]}]}\n'
        "Known threats (if the document describes one of these techniques, even under another name or a different variant, set its existing_key instead of creating a duplicate):\n" + known + "\n"
        "Reuse one of these event types when it fits: " + ", ".join(event_types) + ".\n"
        "Rules: only attacks the document actually describes; at most 5; observables must come from the "
        "document or be standard for the technique; no real organisations' infrastructure; payload "
        "examples are strings as they would appear in logs."
    )


def _clean_regex(pattern: Any) -> Optional[str]:
    if not isinstance(pattern, str):
        return None
    p = pattern.strip().lower()
    if not (3 <= len(p) <= 200) or _NESTED_QUANTIFIER.search(p):
        return None
    try:
        rx = re.compile(p)
    except re.error:
        return None
    return None if rx.search("") else p


def _strs(value: Any, limit: int, size: int = 300) -> List[str]:
    if not isinstance(value, list):
        return []
    return [str(v)[:size] for v in value if isinstance(v, (str, int, float)) and str(v).strip()][:limit]


_STOP = {"a", "an", "and", "the", "of", "in", "on", "to", "for", "with", "via", "through", "using", "by",
         "attack", "attacks", "attempt", "attempts", "abuse", "exploit", "exploitation", "based", "vulnerability",
         "vulnerabilities"}
_ACRONYMS = {"rce": "remote code execution", "sqli": "sql injection", "xss": "cross site scripting",
             "ssrf": "server side request forgery", "csrf": "cross site request forgery",
             "lfi": "local file inclusion", "rfi": "remote file inclusion", "dos": "denial of service",
             "ddos": "distributed denial of service", "c2": "command and control", "mitm": "man in the middle",
             "xxe": "xml external entity", "idor": "insecure direct object reference"}
_HEAD_SPLIT = re.compile(r"\s+(?:via|through|using|by|against|targeting|on|in|from|with)\s+|\(|:|\s[-\u2013\u2014]\s")


def _tokens(text: str) -> List[str]:
    words = re.findall(r"[a-z0-9]+", text.lower().replace("_", " "))
    out: List[str] = []
    for w in words:
        out.extend(_ACRONYMS.get(w, w).split())
    return [w for w in out if w not in _STOP]


def _head(name: str) -> Tuple[str, ...]:
    """The attack itself, without its qualifier: "Remote Code Execution (RCE) via X" -> remote code execution."""
    return tuple(dict.fromkeys(_tokens(_HEAD_SPLIT.split(name.replace("_", " "), 1)[0])))


def _same(name_a: str, mitre_a: str, name_b: str, mitre_b: str) -> bool:
    head_a, head_b = _head(name_a), _head(name_b)
    if head_a and head_a == head_b:
        return True
    if not (mitre_a and mitre_b and mitre_a.split(".")[0] == mitre_b.split(".")[0]):
        return False
    a, b = set(_tokens(name_a)), set(_tokens(name_b))
    if not a or not b:
        return False
    # Same technique family and one name's attack words are contained in the other's, or they mostly overlap.
    return (len(head_a) >= 2 and set(head_a) <= b) or (len(head_b) >= 2 and set(head_b) <= a) \
        or len(a & b) / len(a | b) >= 0.6


def same_threat(name: str, mitre: str, catalog: Catalog) -> Optional[str]:
    """The catalogue key of a known attack that ``name`` (with ATT&CK ``mitre``) describes, if any."""
    for c in catalog.concepts:
        if c.kind == "ATTACK" and (_same(name, mitre, c.label, c.mitre or "") or _same(name, mitre, c.key, c.mitre or "")):
            return c.key
    return None


def parse_discovery(payload: Dict[str, Any], catalog: Catalog) -> List[Dict[str, Any]]:
    """Validate the analyst's threats; known techniques are returned as ``existing_key`` updates."""
    out: List[Dict[str, Any]] = []
    for item in (payload.get("threats") or [])[:5]:
        if not isinstance(item, dict) or not str(item.get("name") or "").strip():
            continue
        existing = str(item.get("existing_key") or "").upper()
        evidence = _strs(item.get("evidence"), 5)
        name = str(item["name"]).strip()[:120]
        mitre_raw = str(item.get("mitre_technique") or "").upper()
        if existing not in catalog.by_key:
            # Models often name a known technique differently ("RCE via unsafe shell" vs "RCE via
            # unsafe input handling"): fold it into the catalogue threat instead of learning a duplicate.
            existing = same_threat(name, mitre_raw, catalog) or ""
        if not existing:
            existing = next((d["key"] for d in out if "key" in d and _same(name, mitre_raw, d["name"],
                                                                            d.get("mitre_technique") or "")), "")
            if existing:  # the same document listed it twice
                twin = next(d for d in out if d.get("key") == existing)
                twin["evidence"] = (twin["evidence"] + evidence)[:5]
                continue
        if existing in catalog.by_key:
            if not any(d.get("existing_key") == existing for d in out):
                out.append({"existing_key": existing, "evidence": evidence})
            continue
        if re.fullmatch(r"[A-Z0-9_]+", name):  # the model sometimes answers with a key: make it readable
            name = name.replace("_", " ").title().replace("Ldap", "LDAP").replace("Sql", "SQL").replace("Xss", "XSS")
        mitre = mitre_raw
        category = str(item.get("category") or "").upper().replace(" ", "_").replace("-", "_")
        severity = str(item.get("severity") or "MEDIUM").upper()
        event_type = str(item.get("event_type") or "").upper()
        surfaces = [s for s in _strs(item.get("surfaces"), 2, 8) if s.upper() in ("WEB", "EVENT")]
        triggers = [t for t in (_clean_regex(x) for x in (item.get("triggers") or [])[:4]) if t]
        if not triggers:
            words = re.escape(name.lower())
            triggers = [words.replace(r"\ ", r"[\s-]+")]
        observables = item.get("observables") if isinstance(item.get("observables"), dict) else {}
        out.append({
            "key": make_key(name),
            "name": name,
            "category": category if category in TACTICS else "INITIAL_ACCESS",
            "mitre_technique": mitre if _MITRE.match(mitre) else None,
            "severity": severity if severity in SEVERITIES else "MEDIUM",
            "event_type": event_type if _EVENT_TYPE.match(event_type) else make_key(name)[:32],
            "surfaces": [s.upper() for s in surfaces] or ["WEB"],
            "description": str(item.get("description") or "")[:600],
            "procedure": _strs(item.get("procedure"), 8),
            "observables": _clip(observables),
            "triggers": triggers,
            "evidence": evidence,
        })
    return out


def _clip(obj: Any, depth: int = 0) -> Any:
    """Bound the size of agent-provided nested data."""
    if depth > 3:
        return None
    if isinstance(obj, dict):
        return {str(k)[:40]: _clip(v, depth + 1) for k, v in list(obj.items())[:20]}
    if isinstance(obj, list):
        return [_clip(v, depth + 1) for v in obj[:20]]
    if isinstance(obj, str):
        return obj[:300]
    if isinstance(obj, (int, float, bool)) or obj is None:
        return obj
    return str(obj)[:300]


async def discover_threats(runtime, title: str, text: str, catalog: Catalog) -> List[Dict[str, Any]]:
    data = await _json_call(runtime, _discovery_prompt(catalog), f"Document: {title}\n\n{text[:MAX_DOC_CHARS]}",
                            max_tokens=6000, temperature=0.0)
    return parse_discovery(data, catalog)


# ------------------------------------------------------------------------------ emulation
_ENGINEER_SYSTEM = (
    "You are a detection-validation engineer writing attack EMULATIONS for a SOC training lab. "
    "An emulation is a small Python module with def generate(ctx) that yields the telemetry an "
    "attack leaves behind in the lab: log records only. It never sends network traffic, never "
    "touches real systems and never contains working exploit code; payload strings appear only as "
    "they would be recorded in logs. It runs in a sandbox with this SDK:\n" + SDK_REFERENCE +
    "Rules: yield exactly ctx.count records; follow the threat's procedure and observables; vary "
    "values with ctx randomness; attacker addresses come from ctx.attacker_ip(slot); use only the "
    "record builder of the requested surface (ctx.web or ctx.event, never both); you may mix in a few "
    "ctx.benign() records (at most 20%); keep it under 120 lines; no classes, no other imports, no "
    "names starting with an underscore. Spell event names, field names and values exactly as the "
    "threat's observables and SENTRIX's detections do (if a detection looks for auth\\.login_failed, "
    "write auth.login_failed, not auth.login_failure): reuse their vocabulary, do not paste regexes.\n"
    'Return JSON: {"code":"the full Python module","name":"short display name",'
    '"description":"one sentence on what the emulation produces","rate_per_second":4,'
    '"summary":"what you did or changed"}. rate_per_second is records per second at full intensity '
    "(web: 1 to 20; event: 0.2 to 5)."
)


def _detections_brief(patterns: List[Dict[str, Any]]) -> str:
    lines = [f"- {p['kind']} on {p.get('match_field', 'any')}: {p['pattern'][:160]} ({p['name'][:60]})"
             for p in patterns if p.get("kind") != "WATCH"][:14]
    return "\n".join(lines) or "- none learned yet"


def _profile(threat: Dict[str, Any]) -> str:
    keep = ("key", "name", "kind", "category", "mitre_technique", "severity", "event_type", "description",
            "procedure", "observables", "evidence")
    return json.dumps({k: threat.get(k) for k in keep}, default=str, indent=1)[:5000]


def _strip_fences(code: str) -> str:
    code = code.strip()
    if code.startswith("```"):
        code = re.sub(r"^```[a-zA-Z]*\n?", "", code)
        code = re.sub(r"\n?```\s*$", "", code)
    return code.strip() + "\n"


def _parse_engineer(data: Dict[str, Any], surface: str) -> Dict[str, Any]:
    code = data.get("code")
    if not isinstance(code, str) or "def generate" not in code:
        raise AgentError("the model did not return a generate(ctx) module", "BAD_OUTPUT")
    lo, hi = (0.2, 5.0) if surface == "EVENT" else (1.0, 20.0)
    try:
        rate = float(data.get("rate_per_second") or (1 if surface == "EVENT" else 4))
    except (TypeError, ValueError):
        rate = 1.0 if surface == "EVENT" else 4.0
    return {"code": _strip_fences(code), "name": str(data.get("name") or "")[:120],
            "description": str(data.get("description") or "")[:500],
            "rate_per_second": max(lo, min(hi, rate)), "summary": str(data.get("summary") or "")[:500]}


async def write_emulation(runtime, threat: Dict[str, Any], surface: str, patterns: List[Dict[str, Any]],
                          example_code: Optional[str], previous: Optional[Tuple[str, str]] = None) -> Dict[str, Any]:
    parts = [f"Threat profile:\n{_profile(threat)}", f"Surface: {surface} (use ctx.{'event' if surface == 'EVENT' else 'web'})",
             f"SENTRIX's learned detections for this threat (the emulation should trigger them because it "
             f"reproduces the attack with the same event and field names, not by pasting regexes):\n{_detections_brief(patterns)}"]
    if example_code:
        parts.append(f"Example emulation for another threat on the same surface (style reference):\n{example_code[:2500]}")
    if previous:
        code, feedback = previous
        parts.append(f"Your previous attempt:\n{code[:6000]}\nThe verifier rejected it: {feedback}\nFix it.")
    data = await _json_call(runtime, _ENGINEER_SYSTEM, "\n\n".join(parts), max_tokens=5000)
    return _parse_engineer(data, surface)


async def rewrite_emulation(runtime, threat: Dict[str, Any], surface: str, patterns: List[Dict[str, Any]],
                            current_code: str, instruction: str, last_report: Optional[Dict[str, Any]],
                            feedback: Optional[str] = None) -> Dict[str, Any]:
    report = ""
    if last_report:
        report = json.dumps({k: last_report.get(k) for k in ("passed", "failure", "checks", "score")}, default=str)[:2500]
    parts = [f"Threat profile:\n{_profile(threat)}", f"Surface: {surface}",
             f"SENTRIX's learned detections for this threat:\n{_detections_brief(patterns)}",
             f"Current emulation code:\n{current_code[:6000]}",
             f"Last verification / run result: {report or 'none'}",
             f"The administrator asks: {instruction.strip()[:1000]}\n"
             "Apply that change to the current code; keep everything else that works. If the request "
             "conflicts with the sandbox rules or would turn the emulation into real attack tooling, keep "
             "the code safe and say so in summary."]
    if feedback:
        parts.append(f"Your previous rewrite was rejected by the verifier: {feedback}\nFix it.")
    data = await _json_call(runtime, _ENGINEER_SYSTEM, "\n\n".join(parts), max_tokens=5000)
    return _parse_engineer(data, surface)


# ------------------------------------------------------------------------------ judge
_JUDGE_SYSTEM = (
    "You review attack emulations for a SOC training lab. Given a threat profile, an overview of every "
    "record an emulation produced and a sample of them, judge how faithfully the records represent the threat's procedure and "
    "observables (realistic paths, payloads, status codes, sources, rates, event types). Return JSON "
    '{"score": 0.0 to 1.0, "issues": ["specific problems, empty if none"], "strengths": ["..."]}.'
)


def _compact(r: Dict[str, Any]) -> Dict[str, Any]:
    out = {k: v for k, v in r.items() if k not in ("detections", "id", "timestamp", "host", "threat", "emulation_id")
           and v not in (None, "", [], {})}
    pj = out.get("payload_json")
    if isinstance(pj, str):  # show the payload as data, not as an escaped string the cut-off could break
        try:
            out["payload_json"] = json.loads(pj)
        except ValueError:
            pass
    return out


def judge_view(records: List[Dict[str, Any]], limit: int = 20) -> Tuple[str, List[str]]:
    """What the judge reads: an overview of every record in order (each distinct kind of record and how
    many there are) and a sample that includes the first record of every kind, so a multi-stage attack
    whose later stages are a handful of records at the end is judged on all of its stages."""
    def shape(r: Dict[str, Any]) -> str:
        if "method" in r:
            return f"{r.get('method')} {r.get('path')} {r.get('status')}{'' if r.get('threat') else ' (normal)'}"
        payload = _compact(r).get("payload_json")
        event = payload.get("event") if isinstance(payload, dict) else None
        return f"{r.get('event_type')} {r.get('signature_name')}{f' event={event}' if event else ''}" \
               f"{'' if r.get('threat') else ' (normal)'}"
    stages: Dict[str, List[int]] = {}
    for i, r in enumerate(records):
        stages.setdefault(shape(r)[:160], []).append(i)
    lines = [f"- records {ix[0] + 1}-{ix[-1] + 1} ({len(ix)}x): {k}" if len(ix) > 1 else f"- record {ix[0] + 1}: {k}"
             for k, ix in list(stages.items())[:30]]
    overview = f"{len(records)} records, in order of first appearance:\n" + "\n".join(lines)
    picked = sorted({ix[0] for ix in stages.values()})[:limit]
    for i in range(len(records)):  # fill the rest with records from the start
        if len(picked) >= limit:
            break
        if i not in picked:
            picked.append(i)
    picked = sorted(set(picked))[:limit]
    sample = [f"#{i + 1}: " + json.dumps(_compact(records[i]), default=str)[:700] for i in picked]
    return overview, sample


async def judge(runtime, threat: Dict[str, Any], surface: str, records: List[Dict[str, Any]]) -> Dict[str, Any]:
    overview, sample = judge_view(records)
    data = await _json_call(runtime, _JUDGE_SYSTEM,
                            f"Threat profile:\n{_profile(threat)}\nSurface: {surface} (the lab replays records about "
                            f"{'1 s' if surface.upper() == 'EVENT' else '0.1 s'} apart, so the order is the timeline)\n"
                            f"Overview of the whole output:\n"
                            f"{overview}\nSample records (numbered by position):\n" + "\n".join(sample),
                            max_tokens=2000, temperature=0.0)
    try:
        score = max(0.0, min(1.0, float(data.get("score"))))
    except (TypeError, ValueError):
        raise AgentError("the judge returned no score", "BAD_OUTPUT")
    return {"score": round(score, 2), "issues": _strs(data.get("issues"), 6), "strengths": _strs(data.get("strengths"), 4)}


# ------------------------------------------------------------------------------ detection refinement
_REFINE_SYSTEM = (
    "You are a senior detection engineer. The records below are attack telemetry for one threat that "
    "SENTRIX's current detections miss. Write up to 5 detections that catch them without matching "
    "normal web-shop traffic (product pages, cart, checkout, search for ordinary words, logins). Return "
    'JSON {"detections":[{"kind":"SIGNATURE|THRESHOLD","name":"short title","pattern":"lower-case Python regex",'
    '"field":"any|path|query|user_agent|message|status|request","threshold_count":null,"window_seconds":null,'
    '"rationale":"why"}]}. Fields are URL-decoded and lower-cased before matching; the request field reads '
    "like '401 post /api/auth/login'. Prefer specific signatures; no nested quantifiers."
)


async def refine_detections(runtime, threat: Dict[str, Any], missed: List[Dict[str, Any]]) -> List[PatternDraft]:
    brief = [json.dumps({k: v for k, v in r.items() if k not in ("detections", "id", "timestamp", "threat")},
                        default=str)[:400] for r in missed[:8]]
    data = await _json_call(runtime, _REFINE_SYSTEM,
                            f"Threat profile:\n{_profile(threat)}\nMissed records:\n" + "\n".join(brief),
                            max_tokens=3000, temperature=0.0)
    out: List[PatternDraft] = []
    for item in (data.get("detections") or [])[:5]:
        if not isinstance(item, dict):
            continue
        kind = str(item.get("kind") or "").upper()
        pattern = str(item.get("pattern") or "").strip().lower()
        if kind not in ("SIGNATURE", "THRESHOLD") or not pattern:
            continue
        fld = str(item.get("field") or "any").lower()
        count, window = item.get("threshold_count"), item.get("window_seconds")
        out.append(PatternDraft(
            kind=kind, name=str(item.get("name") or threat["name"])[:255], pattern=pattern,
            match_field=fld if fld in FIELDS else "any", category=threat["category"], severity=threat["severity"],
            event_type=threat["event_type"], mitre_technique=threat.get("mitre_technique"),
            threshold_count=int(count) if isinstance(count, (int, float)) and count > 0 else None,
            threshold_window_seconds=int(window) if isinstance(window, (int, float)) and window > 0 else None,
            rationale=str(item.get("rationale") or "Written to catch emulated attack telemetry the existing detections missed.")[:1000],
            evidence="Refined against the threat's verified emulation output.",
            learned_by=f"refine:{agent_label(runtime)}"[:32], prior_confidence=0.5, threat_key=threat["key"]))
    return out


# ------------------------------------------------------------------------------ offline template
def _unescape(pattern: str) -> str:
    return re.sub(r"\\(.)", r"\1", pattern)


def offline_emulation(threat: Dict[str, Any], surface: str, patterns: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Deterministic emulation from the threat's observables and the literal indicators SENTRIX
    learned (quoted payloads, IOCs). Used when no AI model is available. None if there is
    nothing concrete to reproduce."""
    obs = (threat.get("observables") or {})
    literals: List[str] = []
    for p in patterns:
        if p["kind"] == "IOC":
            literals.append(p["pattern"])
        elif p["kind"] == "SIGNATURE" and p["name"].startswith("Quoted indicator"):
            literals.append(_unescape(p["pattern"]))
    if surface == "EVENT":
        ev = obs.get("event") if isinstance(obs.get("event"), dict) else {}
        examples = [s for s in (ev.get("signature_examples") or []) if isinstance(s, str)] + literals
        if not examples:
            return None
        protocol = (ev.get("protocols") or ["TCP"])[0]
        ports = [int(p) for p in (ev.get("ports") or []) if str(p).isdigit()] or [443]
        code = (
            f'"""Offline template emulation for {threat["name"]} (no AI model was available)."""\n\n'
            f"EXAMPLES = {json.dumps(examples[:12])}\nPORTS = {json.dumps(ports[:8])}\n\n\n"
            "def generate(ctx):\n"
            "    sources = [ctx.attacker_ip(0), ctx.attacker_ip(1)]\n"
            "    for _ in range(ctx.count):\n"
            "        example = ctx.choice(EXAMPLES)\n"
            f"        yield ctx.event({json.dumps(threat['event_type'])}, ctx.choice(sources), ctx.internal_ip(), "
            f"protocol={json.dumps(str(protocol))}, port=ctx.choice(PORTS), severity={json.dumps(threat['severity'])}, "
            f"signature={json.dumps(threat['name'][:100])}, payload={{\"message\": example}})\n")
        return {"code": code, "name": threat["name"], "description": f"Template emulation of {threat['name']} sensor events.",
                "rate_per_second": 1.0, "summary": "Offline template built from the threat's signature examples."}
    web = obs.get("web") if isinstance(obs.get("web"), dict) else {}
    queries = [q for q in (web.get("query_examples") or []) if isinstance(q, str)]
    paths = [p for p in (web.get("paths") or []) if isinstance(p, str) and p.startswith("/")] or ["/api/search"]
    payloads = queries + [f"q={lit}" for lit in literals if "/" not in lit[:1]]
    path_payloads = [lit for lit in literals if lit.startswith("/")]
    if not payloads and not path_payloads:
        return None
    statuses = [int(s) for s in (web.get("status_codes") or []) if str(s).isdigit()] or [403]
    agents = [u for u in (web.get("user_agents") or []) if isinstance(u, str)]
    code = (
        f'"""Offline template emulation for {threat["name"]} (no AI model was available)."""\n\n'
        f"QUERIES = {json.dumps(payloads[:12])}\nPATH_PROBES = {json.dumps(path_payloads[:12])}\n"
        f"PATHS = {json.dumps(paths[:8])}\nSTATUSES = {json.dumps(statuses[:6])}\nAGENTS = {json.dumps(agents[:4])}\n\n\n"
        "def generate(ctx):\n"
        "    attacker = ctx.attacker_ip(0)\n"
        "    for _ in range(ctx.count):\n"
        "        ua = ctx.choice(AGENTS) if AGENTS else ctx.user_agent('curl')\n"
        "        if PATH_PROBES and (not QUERIES or ctx.random() < 0.5):\n"
        "            path, query = ctx.choice(PATH_PROBES), ''\n"
        "        else:\n"
        "            path, query = ctx.choice(PATHS), ctx.choice(QUERIES)\n"
        "        yield ctx.web('GET', path, ctx.choice(STATUSES), query=query, client_ip=attacker, user_agent=ua, "
        f"level='WARN', message={json.dumps(threat['name'][:80] + ' attempt')}, signature={json.dumps(threat['name'][:100])})\n")
    return {"code": code, "name": threat["name"], "description": f"Template emulation of {threat['name']} requests.",
            "rate_per_second": 3.0, "summary": "Offline template built from the threat's observables and learned indicators."}
