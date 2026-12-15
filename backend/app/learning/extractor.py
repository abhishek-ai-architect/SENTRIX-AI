"""Read a knowledge document the way a detection engineer does and draft detection logic.

A senior analyst reading a threat report asks four questions, and each answer becomes a
pattern kind:

* *What would this look like in my logs?*      -> SIGNATURE (regex over log fields)
* *Which concrete indicators can I block?*     -> IOC (IP, domain, hash, URL)
* *How much of it is normal before I worry?*   -> THRESHOLD (N requests / window / source)
* *What should I check when it happens?*       -> WATCH (guidance handed to the agents)

Two sources feed the drafts:

1. **Concept playbook** - the analyst's own expertise. When a document discusses a known
   technique (SQL injection, credential stuffing, scanning, ...), the vetted detections for
   that technique are activated and attributed to the document.
2. **Document-specific evidence** - literal log strings and payloads quoted in the text,
   indicators of compromise, numeric thresholds ("10 failed logins within 60 seconds"),
   Windows event IDs and "Detection Indicators" bullet lists.

The playbook is the threat catalogue (``app.threats.catalog``), loaded from the database:
seeded threats plus every threat the Threat Analyst agent discovered in earlier documents.
An optional LLM pass (``app.learning.llm``) adds signatures the playbook does not know;
all drafts pass through ``app.learning.validation`` before they are stored.
"""
from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional, Tuple

from app.learning.normalize import record_fields
from app.threats.catalog import Catalog, Concept, current as current_catalog

MITRE_RE = re.compile(r"\bT\d{4}(?:\.\d{3})?\b")

SEVERITIES = ("CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO")


@dataclass
class PatternDraft:
    kind: str
    name: str
    pattern: str
    category: str
    severity: str
    event_type: str
    match_field: str = "any"
    mitre_technique: Optional[str] = None
    threshold_count: Optional[int] = None
    threshold_window_seconds: Optional[int] = None
    rationale: str = ""
    evidence: str = ""
    learned_by: str = "heuristic"
    prior_confidence: float = 0.6
    threat_key: Optional[str] = None

    def key(self) -> Tuple[str, str, str]:
        return self.kind, self.match_field, self.pattern.strip().lower()


# Generic log semantics (not threats): which event type a document-agnostic rule belongs to.
# The concrete threat is whichever catalogue entry raises that event type.
ROLE_EVENT_TYPES = {"ioc": "C2_BEACON", "login": "AUTH_FAILURE", "scan": "RECON", "rate": "WEB_SCRAPING"}


# --- document-specific evidence ---------------------------------------------------------------

_WATCH_HEADING = re.compile(
    r"^\s*#*\s*(?:detection|indicator|ioc|monitor|watch|hunt|signs?|what to look|telemetry|log pattern|common signatures?|signatures?)",
    re.IGNORECASE)
_BULLET = re.compile(r"^\s*(?:[-*•]|\d+[.)])\s+(.{12,})$")
_HEADING = re.compile(r"^\s*(?:#+\s+.+|[A-Z][A-Za-z0-9 &/()'-]{2,60}:)\s*$")
_BACKTICK = re.compile(r"`([^`\n]{3,120})`")
_DQUOTE = re.compile(r"\"([^\"\n]{3,120})\"")
_SPECIAL = re.compile(r"[<>'\"/\\%;=()|&$]")
_EVENT_ID = re.compile(r"\bEvent\s*ID\s*[:#]?\s*(\d{3,5})\b", re.IGNORECASE)

_IPV4 = re.compile(r"\b((?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\[?\.\]?(?:25[0-5]|2[0-4]\d|1?\d?\d)){3})\b")
_DOMAIN = re.compile(r"\b((?:[a-z0-9-]{1,63}\[?\.\]?)+(?:com|net|org|io|ru|cn|xyz|top|info|biz|cc|onion|su))\b", re.I)
_HASH = re.compile(r"\b([a-f0-9]{64}|[a-f0-9]{40}|[a-f0-9]{32})\b", re.I)
_URL = re.compile(r"\b(h(?:tt|xx)ps?://[^\s\"'<>)]+)", re.I)
_IOC_CONTEXT = re.compile(
    r"malicious|attacker[\s-]+(?:controlled|owned|ip|domain|server|host)|adversary[\s-]+infrastructure|\bc2\b|command[\s-]*and[\s-]*control|\biocs?\b|indicators?\s+of\s+compromise|"
    r"blocklist|blacklist|denylist|threat\s+actor|exfil|beacon|known[\s-]+bad|attacker[\s-]+infrastructure", re.I)
# Bibliography / citation lines: their URLs are sources, not indicators.
_CITATION = re.compile(r"^\s*\[\d+\]|retrieved|available\s+(?:at|from)|accessed|references?\b|\bdoi\b|\bvol\.?\s*\d|"
                       r"\bpp\.\s*\d|\(\d{4}\)|\bet\s+al\b|\.pdf\b|journal|proceedings|whitepaper", re.I)
_BENIGN_DOMAINS = {"attack.mitre.org", "mitre.org", "nist.gov", "example.com", "github.com", "microsoft.com"}

_UNIT_SECONDS = {"s": 1, "sec": 1, "secs": 1, "second": 1, "seconds": 1, "m": 60, "min": 60, "mins": 60,
                 "minute": 60, "minutes": 60, "h": 3600, "hr": 3600, "hour": 3600, "hours": 3600}
_THRESHOLD = re.compile(
    r"(\d{1,4})\+?\s+(?:or\s+more\s+)?(failed|unsuccessful|invalid|denied|blocked|rejected|refused|forbidden|suspicious|malicious)?\s*"
    r"(login|logon|authentication|auth|password|connection|request|scan|probe|404|error)s?\s*"
    r"(?:attempts?|failures?|requests?|errors?|responses?)?\s+"
    r"(?:in|within|over|per|during)\s+(?:a\s+|an\s+)?(\d{1,4})?\s*"
    r"(seconds?|secs?|minutes?|mins?|hours?|hrs?|[smh])\b", re.I)


def normalize_space(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def _primary_mitre(text: str) -> Optional[str]:
    counts = Counter(MITRE_RE.findall(text))
    return counts.most_common(1)[0][0] if counts else None


def detect_concepts(text: str, catalog: Optional[Catalog] = None) -> List[Tuple[Concept, int]]:
    """Threats the document discusses, strongest first (needs 2+ mentions, or 1 in a short text)."""
    found = []
    low = text.lower()
    for concept in (catalog or current_catalog()).detectable:
        hits = len(re.findall(concept.triggers, low))
        if hits >= 2 or (hits == 1 and len(low) < 4000):
            found.append((concept, hits))
    found.sort(key=lambda pair: -pair[1])
    return found


def _concept_for(line: str, fallback: Optional[Concept], catalog: Optional[Catalog] = None) -> Optional[Concept]:
    low = line.lower()
    best, best_hits = None, 0
    for concept in (catalog or current_catalog()).detectable:
        hits = len(re.findall(concept.triggers, low))
        if hits > best_hits:
            best, best_hits = concept, hits
    return best or fallback


def _from_concept(concept: Concept, mitre: Optional[str], evidence: str) -> List[PatternDraft]:
    # The document's technique wins when it is the same technique and at least as specific.
    same = mitre and mitre.split(".")[0] == concept.mitre.split(".")[0]
    tech = mitre if same and ("." in mitre or "." not in concept.mitre) else concept.mitre
    drafts = [
        PatternDraft(
            kind="SIGNATURE", name=name, pattern=regex, match_field=fld, category=concept.category,
            severity=concept.severity, event_type=concept.event_type, threat_key=concept.key, mitre_technique=tech,
            rationale=f"{concept.label}: vetted detection activated because the document discusses this technique.",
            evidence=evidence, prior_confidence=0.75)
        for name, regex, fld in concept.signatures
    ]
    if concept.threshold:
        name, selector, fld, count, window = concept.threshold
        drafts.append(PatternDraft(
            kind="THRESHOLD", name=name, pattern=selector, match_field=fld, category=concept.category,
            severity=concept.severity, event_type=concept.event_type, threat_key=concept.key, mitre_technique=tech,
            threshold_count=count, threshold_window_seconds=window,
            rationale=f"{concept.label}: alert when one source exceeds {count} matching requests in {window}s.",
            evidence=evidence, prior_confidence=0.6))
    for note in concept.watch:
        drafts.append(PatternDraft(
            kind="WATCH", name=f"{concept.label}: {note[:80]}", pattern=note, category=concept.category,
            severity=concept.severity, event_type=concept.event_type, threat_key=concept.key, mitre_technique=tech,
            rationale="Analyst playbook guidance for this technique.", evidence=evidence, prior_confidence=0.7))
    return drafts


def _literal_signatures(text: str, fallback: Optional[Concept], mitre: Optional[str],
                        catalog: Catalog) -> List[PatternDraft]:
    drafts: List[PatternDraft] = []
    for line in text.splitlines():
        candidates = [m.group(1) for m in _BACKTICK.finditer(line)]
        candidates += [m.group(1) for m in _DQUOTE.finditer(line) if _SPECIAL.search(m.group(1))]
        for literal in candidates:
            # Live fields are URL-decoded before matching, so the literal must be too.
            literal = record_fields({"path": literal.strip()})["path"].strip()
            if len(literal) < 3 or len(set(literal)) < 3 or literal.isdigit():
                continue
            concept = _concept_for(line, fallback, catalog)
            if concept is None:
                continue
            drafts.append(PatternDraft(
                kind="SIGNATURE", name=f"Quoted indicator: {literal[:60]}", pattern=re.escape(literal),
                match_field="any", category=concept.category, severity=concept.severity,
                event_type=concept.event_type, threat_key=concept.key, mitre_technique=_line_mitre(line) or mitre or concept.mitre,
                rationale="Literal string quoted in the document as something seen in attack traffic or logs.",
                evidence=normalize_space(line)[:500], prior_confidence=0.55))
        for match in _EVENT_ID.finditer(line):
            concept = _concept_for(line, fallback, catalog)
            if concept is None:
                continue
            eid = match.group(1)
            drafts.append(PatternDraft(
                kind="SIGNATURE", name=f"Windows Event ID {eid}", pattern=rf"\b(?:event\s*id|eventid)\D{{0,3}}{eid}\b",
                match_field="message", category=concept.category, severity=concept.severity,
                event_type=concept.event_type, threat_key=concept.key, mitre_technique=_line_mitre(line) or mitre or concept.mitre,
                rationale=f"The document names Windows event {eid} as evidence of {concept.label.lower()}.",
                evidence=normalize_space(line)[:500], prior_confidence=0.65))
    return drafts


def _line_mitre(line: str) -> Optional[str]:
    found = MITRE_RE.findall(line)
    return found[0] if found else None


def _defang(value: str) -> str:
    return value.replace("[.]", ".").replace("[", "").replace("]", "").replace("hxxp", "http")


def _is_private(ip: str) -> bool:
    a, b = (int(p) for p in ip.split(".")[:2])
    return a in (10, 127, 0) or (a == 172 and 16 <= b <= 31) or (a == 192 and b == 168) or a >= 224


def _iocs(text: str, fallback: Optional[Concept], mitre: Optional[str],
          catalog: Catalog) -> List[PatternDraft]:
    drafts: List[PatternDraft] = []
    for line in text.splitlines():
        defanged = "[.]" in line or "hxxp" in line.lower()
        prose = _URL.sub(" ", line)  # judge the sentence, not words inside the URLs it contains
        if not defanged and (not _IOC_CONTEXT.search(prose) or _CITATION.search(line)):
            continue
        concept = _concept_for(line, fallback, catalog) or catalog.first_for_event_type(ROLE_EVENT_TYPES["ioc"])
        if concept is None:
            continue
        values: List[Tuple[str, str]] = []
        for m in _IPV4.finditer(line):
            ip = _defang(m.group(1))
            if not _is_private(ip):
                values.append(("IP", ip))
        for m in _URL.finditer(line):
            values.append(("URL", _defang(m.group(1)).rstrip(".,;")))
        for m in _DOMAIN.finditer(line):
            dom = _defang(m.group(1)).lower().strip(".")
            if dom not in _BENIGN_DOMAINS and not any(dom in u for _, u in values) and "." in dom:
                values.append(("domain", dom))
        for m in _HASH.finditer(line):
            values.append(("hash", m.group(1).lower()))
        for label, value in values:
            drafts.append(PatternDraft(
                kind="IOC", name=f"IOC {label}: {value[:80]}", pattern=value, match_field="any",
                category=concept.category, severity="HIGH", event_type=concept.event_type, threat_key=concept.key,
                mitre_technique=_line_mitre(line) or mitre or concept.mitre,
                rationale=f"Indicator of compromise ({label}) named in the document.",
                evidence=normalize_space(line)[:500], prior_confidence=0.8))
    return drafts


def _thresholds(text: str, fallback: Optional[Concept], mitre: Optional[str],
                catalog: Catalog) -> List[PatternDraft]:
    drafts: List[PatternDraft] = []
    for m in _THRESHOLD.finditer(text):
        count = int(m.group(1))
        noun = m.group(3).lower()
        window = int(m.group(4) or 1) * _UNIT_SECONDS.get(m.group(5).lower(), 60)
        if not (2 <= count <= 5000 and 1 <= window <= 86400):
            continue
        sentence = _sentence_at(text, m.start())
        role = catalog.first_for_event_type
        if noun in ("login", "logon", "authentication", "auth", "password"):
            concept, selector, fld = (role(ROLE_EVENT_TYPES["login"]),
                                      r"^(?:401|429) (?:\w+ )?\S*(?:login|signin|logon|auth)", "request")
        elif noun in ("404", "scan", "probe"):
            concept, selector, fld = role(ROLE_EVENT_TYPES["scan"]), r"\b404\b", "status"
        elif noun == "request" and (m.group(2) or "").lower() in ("rejected", "refused", "forbidden", "denied", "blocked"):
            concept = _concept_for(sentence, fallback, catalog) or role(ROLE_EVENT_TYPES["scan"])
            selector, fld = r"\b4\d\d\b", "status"
        elif noun == "error":
            concept, selector, fld = (_concept_for(sentence, fallback, catalog) or role(ROLE_EVENT_TYPES["scan"])), r"\b5\d\d\b", "status"
        else:
            concept, selector, fld = (_concept_for(sentence, fallback, catalog) or role(ROLE_EVENT_TYPES["rate"])), r".", "any"
        if concept is None:
            continue
        drafts.append(PatternDraft(
            kind="THRESHOLD", name=f"{count} {noun} events in {window}s from one source", pattern=selector,
            match_field=fld, category=concept.category, severity=concept.severity, event_type=concept.event_type, threat_key=concept.key,
            mitre_technique=_line_mitre(sentence) or mitre or concept.mitre,
            threshold_count=count, threshold_window_seconds=window,
            rationale="Numeric threshold stated in the document.", evidence=sentence[:500], prior_confidence=0.7))
    return drafts


def _sentence_at(text: str, pos: int) -> str:
    start = max(text.rfind(".", 0, pos), text.rfind("\n", 0, pos)) + 1
    end_candidates = [i for i in (text.find(".", pos), text.find("\n", pos)) if i != -1]
    end = min(end_candidates) if end_candidates else len(text)
    return normalize_space(text[start:end + 1])


def _watch_items(text: str, fallback: Optional[Concept], mitre: Optional[str],
                 catalog: Catalog) -> List[PatternDraft]:
    drafts: List[PatternDraft] = []
    in_section = False
    for line in text.splitlines():
        if not line.strip():
            continue
        bullet = _BULLET.match(line)
        if not bullet and _HEADING.match(line):
            in_section = bool(_WATCH_HEADING.match(line))
            continue
        if in_section and bullet:
            concept = _concept_for(line, fallback, catalog)
            if concept is None:
                continue
            item = normalize_space(bullet.group(1))
            drafts.append(PatternDraft(
                kind="WATCH", name=f"Watch: {item[:80]}", pattern=item[:600], category=concept.category,
                severity=concept.severity, event_type=concept.event_type, threat_key=concept.key,
                mitre_technique=_line_mitre(line) or mitre or concept.mitre,
                rationale="Detection indicator listed in the document.", evidence=item[:500], prior_confidence=0.7))
    return drafts


def dedupe(drafts: Iterable[PatternDraft]) -> List[PatternDraft]:
    seen: Dict[Tuple[str, str, str], PatternDraft] = {}
    for d in drafts:
        k = d.key()
        if k not in seen or d.prior_confidence > seen[k].prior_confidence:
            seen[k] = d
    return list(seen.values())


def extract_patterns(title: str, text: str, max_patterns: int = 80,
                     catalog: Optional[Catalog] = None) -> List[PatternDraft]:
    """Deterministic detection-engineering pass over one document, against the threat catalogue."""
    catalog = catalog or current_catalog()
    full = f"{title}\n{text}"
    concepts = detect_concepts(full, catalog)
    primary = concepts[0][0] if concepts else None
    mitre = _primary_mitre(full)
    drafts: List[PatternDraft] = []
    for concept, hits in concepts[:4]:
        evidence = f"'{title}' discusses {concept.label.lower()} ({hits} mention{'s' if hits != 1 else ''})."
        drafts.extend(_from_concept(concept, mitre, evidence))
    drafts.extend(_literal_signatures(text, primary, mitre, catalog))
    drafts.extend(_iocs(text, primary, mitre, catalog))
    drafts.extend(_thresholds(text, primary, mitre, catalog))
    drafts.extend(_watch_items(text, primary, mitre, catalog))
    out = dedupe(drafts)
    order = {"IOC": 0, "SIGNATURE": 1, "THRESHOLD": 2, "WATCH": 3}
    out.sort(key=lambda d: (order.get(d.kind, 9), -d.prior_confidence))
    return out[:max_patterns]
