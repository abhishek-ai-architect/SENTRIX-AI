"""Template-first emulation: attack telemetry built straight from what SENTRIX just learned.

Training used to ask the AI to write emulation code, verify it, and retry up to three times per
surface (minutes per document, sometimes a failed run when the model ran out of tokens). The
template path needs no AI and finishes in about a second: every active detection of the threat is
turned into a concrete probe that the detection is proven to match (a sample string generated
from its regex, or the document text it was learned from), and the code replays those probes from
one attacker. The result is ordinary emulation code, verified in the sandbox and approved by an
administrator like any other version; "Rebuild with AI" can still replace it with AI-written code.
"""
from __future__ import annotations

import re
from types import SimpleNamespace
from typing import Any, Dict, List, Optional

try:  # Python 3.11+
    import re._constants as _c  # type: ignore[import-not-found]
    import re._parser as _parser  # type: ignore[import-not-found]
except ImportError:  # pragma: no cover - older interpreters
    import sre_constants as _c  # type: ignore[no-redef]
    import sre_parse as _parser  # type: ignore[no-redef]

from app.learning.normalize import event_fields, record_fields

AUTHOR = "template"
MAX_PROBES = 12
MAX_EXAMPLE = 240
_CATEGORY_CHAR = {
    _c.CATEGORY_DIGIT: "1", _c.CATEGORY_NOT_DIGIT: "a", _c.CATEGORY_SPACE: " ", _c.CATEGORY_NOT_SPACE: "a",
    _c.CATEGORY_WORD: "a", _c.CATEGORY_NOT_WORD: "-",
}
_REQUEST = re.compile(r"^\s*(\d{3})\s+([a-z]+)\s+(/\S*)", re.IGNORECASE)


# ------------------------------------------------------------------------------ examples
def example_for(pattern: str) -> Optional[str]:
    """A short string the regex matches (first alternative, minimum repeats), or None."""
    try:
        tree = _parser.parse(pattern)
    except Exception:
        return None
    try:
        out = _walk(tree)
    except _Unsupported:
        return None
    if out is None or len(out) > MAX_EXAMPLE:
        return None
    return out if re.search(pattern, out, re.IGNORECASE) else None


class _Unsupported(Exception):
    pass


def _walk(items) -> str:
    parts: List[str] = []
    for op, av in items:
        parts.append(_one(op, av))
    return "".join(parts)


def _one(op, av) -> str:
    if op is _c.LITERAL:
        return chr(av)
    if op is _c.NOT_LITERAL:
        return "x" if av != ord("x") else "y"
    if op is _c.ANY:
        return "a"
    if op is _c.AT:
        return ""
    if op is _c.IN:
        negate = any(o is _c.NEGATE for o, _ in av)
        if negate:
            banned = {v for o, v in av if o is _c.LITERAL}
            return next(ch for ch in "xyzq7" if ord(ch) not in banned)
        for o, v in av:
            if o is _c.LITERAL:
                return chr(v)
            if o is _c.RANGE:
                return chr(v[0])
            if o is _c.CATEGORY and v in _CATEGORY_CHAR:
                return _CATEGORY_CHAR[v]
        raise _Unsupported()
    if op is _c.CATEGORY:
        if av in _CATEGORY_CHAR:
            return _CATEGORY_CHAR[av]
        raise _Unsupported()
    if op in (_c.MAX_REPEAT, _c.MIN_REPEAT, getattr(_c, "POSSESSIVE_REPEAT", None)):
        lo, _hi, sub = av
        return _walk(sub) * min(int(lo), 40)
    if op is _c.SUBPATTERN:
        return _walk(av[-1])
    if op is getattr(_c, "ATOMIC_GROUP", None):
        return _walk(av)
    if op is _c.BRANCH:
        _, alternatives = av
        for alt in alternatives:
            try:
                return _walk(alt)
            except _Unsupported:
                continue
        raise _Unsupported()
    if op in (_c.ASSERT, _c.ASSERT_NOT):
        return ""
    raise _Unsupported()


def _literal_for(p: Dict[str, Any]) -> Optional[str]:
    """What to put in the matched field: the IOC itself, the text the pattern was learned from
    (when the pattern matches it), or a generated example."""
    if p["kind"] == "IOC":
        return str(p["pattern"]).strip() or None
    try:
        rx = re.compile(p["pattern"], re.IGNORECASE)
    except re.error:
        return None
    for text in (p.get("evidence"), p.get("rationale")):
        m = rx.search(str(text or ""))
        if m and m.group(0).strip():
            return m.group(0)[:MAX_EXAMPLE]
    return example_for(p["pattern"])


# ------------------------------------------------------------------------------ probes
def _defaults(threat: Dict[str, Any]) -> Dict[str, Any]:
    web = (threat.get("observables") or {}).get("web") or {}
    paths = [x for x in (web.get("paths") or []) if isinstance(x, str) and x.startswith("/")] or ["/api/search"]
    statuses = [int(s) for s in (web.get("status_codes") or []) if str(s).isdigit()] or [403]
    agents = [u for u in (web.get("user_agents") or []) if isinstance(u, str)]
    return {"method": "GET", "path": paths[0], "query": "", "status": statuses[0],
            "ua": agents[0] if agents else "", "message": f"{threat.get('name', 'Attack')[:80]} attempt"}


def _place(field: str, lit: str, base: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    probe = dict(base)
    if field in ("query", "any"):
        probe["query"] = lit
    elif field == "path":
        probe["path"] = lit if lit.startswith("/") else "/" + lit.lstrip()
    elif field == "user_agent":
        probe["ua"] = lit
    elif field == "message":
        probe["message"] = lit
    elif field == "status":
        if not re.fullmatch(r"\d{3}", lit.strip()):
            return None
        probe["status"] = int(lit.strip())
    elif field == "request":
        m = _REQUEST.match(lit)
        if not m:
            return None
        probe["status"], probe["method"], probe["path"] = int(m.group(1)), m.group(2).upper(), m.group(3)
    else:
        return None
    return probe


def _web_fields(probe: Dict[str, Any]) -> Dict[str, str]:
    return record_fields({"path": probe["path"], "query": probe["query"], "user_agent": probe["ua"] or "curl/8.5",
                          "message": probe["message"], "status": probe["status"], "method": probe["method"]})


def _event_fields(probe: Dict[str, Any], name: str) -> Dict[str, str]:
    payload = {"message": probe["message"], "query": probe["query"], "path": probe["path"],
               "user_agent": probe["ua"], "status": probe["status"], "method": probe["method"]}
    return event_fields(SimpleNamespace(signature_name=name, payload_json=payload, source_ip="", destination_ip=""))


def _matches(p: Dict[str, Any], fields: Dict[str, str]) -> bool:
    if p["kind"] == "IOC":
        return str(p["pattern"]).strip().lower() in fields.get("any", "")
    try:
        return bool(re.search(p["pattern"], fields.get(p.get("match_field") or "any", ""), re.IGNORECASE))
    except re.error:
        return False


def probes_for(threat: Dict[str, Any], surface: str, patterns: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """One probe per active detection, each proven to match its detection (deduplicated)."""
    base = _defaults(threat)
    name = str(threat.get("name") or threat.get("key") or "Attack")[:100]
    out: List[Dict[str, Any]] = []
    seen = set()
    for p in patterns:
        if p.get("kind") not in ("SIGNATURE", "IOC", "THRESHOLD") or p.get("status", "ACTIVE") != "ACTIVE":
            continue
        lit = _literal_for(p)
        if not lit:
            continue
        probe = _place(p.get("match_field") or "any", lit, base)
        if probe is None:
            continue
        fields = _web_fields(probe) if surface == "WEB" else _event_fields(probe, name)
        if not _matches(p, fields):
            continue
        key = tuple(sorted(probe.items()))
        if key in seen:
            continue
        seen.add(key)
        out.append(probe)
        if len(out) >= MAX_PROBES:
            break
    return out


# ------------------------------------------------------------------------------ code
def build(threat: Dict[str, Any], surface: str, patterns: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Emulation code that replays the learned indicators, or None if no detection can be turned
    into a probe (the caller then falls back to AI-written code)."""
    probes = probes_for(threat, surface, patterns)
    if not probes:
        # no detection could be turned into a probe: replay the threat's documented examples instead
        from app.emulation.agents import offline_emulation

        return offline_emulation(threat, surface, patterns)
    name = str(threat.get("name") or threat.get("key"))[:100]
    header = (f'"""Template emulation of {name}.\n\nBuilt during training from the {len(probes)} indicator(s) '
              'SENTRIX learned (no AI-written code): one attacker replays\neach probe in turn, so every '
              'learned detection sees the traffic it was written for.\n"""\n\n')
    rows = ",\n".join("    " + repr(p) for p in probes)
    if surface == "EVENT":
        ev = (threat.get("observables") or {}).get("event") or {}
        protocol = str((ev.get("protocols") or ["TCP"])[0]).upper()
        ports = [int(x) for x in (ev.get("ports") or []) if str(x).isdigit()] or [443]
        code = (header + f"NAME = {name!r}\nEVENT_TYPE = {str(threat.get('event_type') or 'WEB_EXPLOIT')!r}\n"
                f"SEVERITY = {str(threat.get('severity') or 'HIGH')!r}\nPROTOCOL = {protocol!r}\n"
                f"PORTS = {ports[:8]!r}\nPROBES = [\n{rows},\n]\n\n\n"
                "def generate(ctx):\n"
                "    attacker = ctx.attacker_ip(0)\n"
                "    target = ctx.internal_ip()\n"
                "    for i in range(ctx.count):\n"
                "        probe = PROBES[i % len(PROBES)]\n"
                "        yield ctx.event(EVENT_TYPE, attacker, target, protocol=PROTOCOL, port=ctx.choice(PORTS),\n"
                "                        severity=SEVERITY, signature=NAME, payload=dict(probe))\n")
        rate = 1.0
    else:
        code = (header + f"NAME = {name!r}\nPROBES = [\n{rows},\n]\n\n\n"
                "def generate(ctx):\n"
                "    attacker = ctx.attacker_ip(0)\n"
                "    for i in range(ctx.count):\n"
                "        probe = PROBES[i % len(PROBES)]\n"
                "        yield ctx.web(probe['method'], probe['path'], probe['status'], query=probe['query'],\n"
                "                      client_ip=attacker, user_agent=probe['ua'] or ctx.user_agent('curl'),\n"
                "                      level='WARN', message=probe['message'], signature=NAME)\n")
        rate = 3.0
    return {"code": code, "name": name, "description": f"Template emulation of {name}, built from its learned indicators.",
            "rate_per_second": rate,
            "summary": f"Template built in training from {len(probes)} learned indicator(s); no AI-written code."}
