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

An optional LLM pass (``app.learning.llm``) adds signatures the playbook does not know;
all drafts pass through ``app.learning.validation`` before they are stored.
"""
from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional, Tuple

from app.learning.normalize import record_fields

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

    def key(self) -> Tuple[str, str, str]:
        return self.kind, self.match_field, self.pattern.strip().lower()


@dataclass(frozen=True)
class Concept:
    key: str
    label: str
    triggers: str                       # regex over the document text
    category: str                       # ATT&CK tactic
    mitre: str
    severity: str
    event_type: str
    signatures: Tuple[Tuple[str, str, str], ...] = ()   # (name, regex, field)
    # (name, selector regex, field, count, window seconds)
    threshold: Optional[Tuple[str, str, str, int, int]] = None
    watch: Tuple[str, ...] = ()


# The analyst's playbook. Regexes run on *normalized* text (URL-decoded twice, '+' -> space,
# lower-cased), so they are written in lower case and need no encoding variants.
PLAYBOOK: Tuple[Concept, ...] = (
    Concept(
        "SQL_INJECTION", "SQL injection",
        r"sql[\s-]*injection|\bsqli\b|union\s+select|sqlmap|or\s+1\s*=\s*1",
        "INITIAL_ACCESS", "T1190", "CRITICAL", "SQL_INJECTION",
        signatures=(
            ("SQL UNION-based injection", r"\bunion(?:\s+|\s*/\*[^*]*\*/\s*)(?:all\s+)?select\b", "query"),
            ("SQL tautology (OR 1=1)", r"'\s*or\s*'?\d+'?\s*=\s*'?\d+|'\s*or\s*'[^']*'\s*=\s*'", "query"),
            ("SQL time-based blind injection", r"\b(?:sleep|pg_sleep|benchmark|waitfor\s+delay)\s*\(", "query"),
            ("SQL comment / stacked query", r"(?:'|;)\s*(?:--|#|/\*)|;\s*(?:drop|insert|update|delete)\s", "query"),
            ("SQL injection tool user agent", r"\bsqlmap\b|\bhavij\b", "user_agent"),
        ),
        watch=(
            "Check whether any injected request returned 200 with an unusually large response or a 500 with a database error (possible successful extraction).",
            "Pivot on the source IP across all endpoints: injection probes usually follow a crawl.",
            "Review database audit logs for queries matching the injected fragments.",
        ),
    ),
    Concept(
        "XSS", "Cross-site scripting",
        r"cross[\s-]*site\s+scripting|\bxss\b|<script|javascript:",
        "INITIAL_ACCESS", "T1189", "HIGH", "WEB_EXPLOIT",
        signatures=(
            ("Script tag injection", r"<\s*script\b|<\s*/\s*script\s*>", "query"),
            ("JavaScript URI injection", r"javascript\s*:", "query"),
            ("HTML event-handler injection", r"\bon(?:error|load|mouseover|focus)\s*=", "query"),
        ),
        watch=(
            "Check whether the payload was stored (POST to a review or comment endpoint) rather than only reflected.",
            "Look for follow-up requests from victim browsers to attacker-controlled hosts.",
        ),
    ),
    Concept(
        "PATH_TRAVERSAL", "Path traversal",
        r"path\s+traversal|directory\s+traversal|\.\./|/etc/passwd|local\s+file\s+inclusion|\blfi\b",
        "INITIAL_ACCESS", "T1190", "HIGH", "WEB_EXPLOIT",
        signatures=(
            ("Directory traversal sequence", r"(?:\.\.[/\\]){2,}|\.{4}//", "any"),
            ("Sensitive file access attempt", r"/etc/(?:passwd|shadow)|win\.ini|boot\.ini|/\.env\b", "any"),
        ),
        watch=(
            "Confirm the response status: a 200 on a traversal request means a file was probably disclosed.",
            "Rotate any secrets stored in files the attacker requested (.env, config files).",
        ),
    ),
    Concept(
        "CREDENTIAL_STUFFING", "Brute force / credential stuffing",
        r"brute[\s-]*force|credential\s+stuffing|password\s+spray|failed\s+(?:login|logon|authentication)|t1110",
        "CREDENTIAL_ACCESS", "T1110.004", "HIGH", "AUTH_FAILURE",
        signatures=(
            ("Failed password (sshd)", r"failed password for|authentication failure", "message"),
            ("Failed logon (Windows 4625)", r"\b(?:event\s*id|eventid)\D{0,3}4625\b", "message"),
        ),
        threshold=("Failed logins from one source", r"^(?:401|429) (?:\w+ )?\S*(?:login|signin|logon|auth)", "request", 5, 60),
        watch=(
            "Look for a successful login from the same source after a streak of failures: that is a likely compromised account.",
            "Count distinct usernames per source IP: many usernames means stuffing, one username means guessing.",
            "Check whether the source rotates IPs within the same ASN or proxy network.",
        ),
    ),
    Concept(
        "WEB_SCANNER", "Vulnerability scanning",
        r"vulnerability\s+scan|web\s+(?:application\s+)?scan|\bnikto\b|\bnuclei\b|dirbuster|gobuster|wpscan|"
        r"acunetix|forced\s+browsing|t1595",
        "RECONNAISSANCE", "T1595.003", "MEDIUM", "RECON",
        signatures=(
            ("Known scanner user agent", r"\b(?:nikto|nuclei|nmap|masscan|zgrab|dirbuster|gobuster|wpscan|acunetix|nessus)\b", "user_agent"),
            ("Probe for admin or secret paths", r"^/(?:\.env|\.git/|wp-login\.php|phpmyadmin|server-status|actuator)", "path"),
        ),
        threshold=("Many 404s from one source", r"\b404\b", "status", 8, 30),
        watch=(
            "A scan is a precursor: watch the same source for exploitation attempts on any path that returned 200.",
            "Check whether the scanner found exposed files (.env, .git) and rotate anything they contain.",
        ),
    ),
    Concept(
        "NETWORK_SCAN", "Network port scanning",
        r"port\s+scan|\bnmap\b|masscan|\bsyn\b.{0,20}(?:scan|stealth)|network\s+service\s+discovery|t1046",
        "DISCOVERY", "T1046", "MEDIUM", "PORT_SCAN",
        signatures=(
            ("TCP SYN / port probe", r"\bsyn\b.{0,40}\b(?:scan|probe|sweep)|\bport\s+(?:scan|probe|sweep)", "message"),
            ("Scan type recorded by sensor", r"\bscan_type\b|\bsyn_stealth\b", "message"),
        ),
        watch=(
            "Count distinct destination hosts and ports per source: a horizontal sweep hits many hosts on few ports, a vertical scan many ports on one host.",
            "Check whether any probed service answered and was then accessed from the same source.",
        ),
    ),
    Concept(
        "PRIVILEGE_ESCALATION", "Privilege escalation",
        r"privilege\s+escalation|\bsudo\b|setuid|cve-2021-3156|baron\s+samedit|t1068|root\s+elevation",
        "PRIVILEGE_ESCALATION", "T1068", "CRITICAL", "PRIVILEGE_ESCALATION",
        signatures=(
            ("Sudo heap-overflow exploit (Baron Samedit)", r"cve-2021-3156|baron\s+samedit|sudo(?:edit)?\W{1,10}-s\W", "message"),
            ("Unexpected root effective UID", r"\"euid\":\s*0\b", "message"),
        ),
        watch=(
            "Compare the process's original and effective user IDs: a non-root user ending up with euid 0 outside sudo policy is an escalation.",
            "Check the host's sudo version against CVE-2021-3156 and look for new SUID binaries or cron entries created afterwards.",
        ),
    ),
    Concept(
        "BOT_SCRAPING", "Automated scraping",
        r"scrap(?:ing|er)|\bbot(?:s|net)?\b|crawler|automated\s+collection",
        "COLLECTION", "T1119", "LOW", "WEB_SCRAPING",
        signatures=(
            ("Scripted HTTP client user agent", r"python-requests|\bcurl/|go-http-client|scrapy|httpclient|wget/", "user_agent"),
        ),
        threshold=("High request rate from one source", r".", "any", 40, 10),
        watch=("Compare the source's request rate and path coverage with normal shoppers; scrapers walk catalogues sequentially.",),
    ),
    Concept(
        "C2_BEACON", "Command-and-control beaconing",
        r"beacon|command[\s-]*and[\s-]*control|\bc2\b|t1071",
        "COMMAND_AND_CONTROL", "T1071.001", "CRITICAL", "C2_BEACON",
        signatures=(
            ("Beacon-like check-in path", r"/(?:beacon|gate\.php|submit\.php|check-?in|heartbeat)\b", "path"),
            ("C2 heartbeat or beacon reported by sensor", r"\bc2\b.{0,40}\b(?:heartbeat|beacon)|\bbeacon_interval", "message"),
        ),
        watch=(
            "Look for fixed or jittered periodic outbound requests from one host to the same destination.",
            "Compare the TLS client fingerprint (JA3) with the organisation's standard browsers.",
        ),
    ),
    Concept(
        "EXFILTRATION", "Data exfiltration",
        r"exfiltrat|data\s+theft|t1048|t1041",
        "EXFILTRATION", "T1048", "CRITICAL", "DATA_EXFILTRATION",
        signatures=(
            ("DNS tunnelling (TXT query volume)", r"\bdns\b.{0,40}\b(?:txt|tunnel)|\"record_type\":\s*\"txt\"", "message"),
        ),
        watch=("Compare outbound volume per host with its 30-day baseline; exfiltration shows as a sustained outlier.",),
    ),
)

CONCEPTS_BY_KEY: Dict[str, Concept] = {c.key: c for c in PLAYBOOK}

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


def detect_concepts(text: str) -> List[Tuple[Concept, int]]:
    """Concepts the document discusses, strongest first (needs 2+ mentions, or 1 in a short text)."""
    found = []
    low = text.lower()
    for concept in PLAYBOOK:
        hits = len(re.findall(concept.triggers, low))
        if hits >= 2 or (hits == 1 and len(low) < 4000):
            found.append((concept, hits))
    found.sort(key=lambda pair: -pair[1])
    return found


def _concept_for(line: str, fallback: Optional[Concept]) -> Optional[Concept]:
    low = line.lower()
    best, best_hits = None, 0
    for concept in PLAYBOOK:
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
            severity=concept.severity, event_type=concept.event_type, mitre_technique=tech,
            rationale=f"{concept.label}: vetted detection activated because the document discusses this technique.",
            evidence=evidence, prior_confidence=0.75)
        for name, regex, fld in concept.signatures
    ]
    if concept.threshold:
        name, selector, fld, count, window = concept.threshold
        drafts.append(PatternDraft(
            kind="THRESHOLD", name=name, pattern=selector, match_field=fld, category=concept.category,
            severity=concept.severity, event_type=concept.event_type, mitre_technique=tech,
            threshold_count=count, threshold_window_seconds=window,
            rationale=f"{concept.label}: alert when one source exceeds {count} matching requests in {window}s.",
            evidence=evidence, prior_confidence=0.6))
    for note in concept.watch:
        drafts.append(PatternDraft(
            kind="WATCH", name=f"{concept.label}: {note[:80]}", pattern=note, category=concept.category,
            severity=concept.severity, event_type=concept.event_type, mitre_technique=tech,
            rationale="Analyst playbook guidance for this technique.", evidence=evidence, prior_confidence=0.7))
    return drafts


def _literal_signatures(text: str, fallback: Optional[Concept], mitre: Optional[str]) -> List[PatternDraft]:
    drafts: List[PatternDraft] = []
    for line in text.splitlines():
        candidates = [m.group(1) for m in _BACKTICK.finditer(line)]
        candidates += [m.group(1) for m in _DQUOTE.finditer(line) if _SPECIAL.search(m.group(1))]
        for literal in candidates:
            # Live fields are URL-decoded before matching, so the literal must be too.
            literal = record_fields({"path": literal.strip()})["path"].strip()
            if len(literal) < 3 or len(set(literal)) < 3 or literal.isdigit():
                continue
            concept = _concept_for(line, fallback)
            if concept is None:
                continue
            drafts.append(PatternDraft(
                kind="SIGNATURE", name=f"Quoted indicator: {literal[:60]}", pattern=re.escape(literal),
                match_field="any", category=concept.category, severity=concept.severity,
                event_type=concept.event_type, mitre_technique=_line_mitre(line) or mitre or concept.mitre,
                rationale="Literal string quoted in the document as something seen in attack traffic or logs.",
                evidence=normalize_space(line)[:500], prior_confidence=0.55))
        for match in _EVENT_ID.finditer(line):
            concept = _concept_for(line, fallback)
            if concept is None:
                continue
            eid = match.group(1)
            drafts.append(PatternDraft(
                kind="SIGNATURE", name=f"Windows Event ID {eid}", pattern=rf"\b(?:event\s*id|eventid)\D{{0,3}}{eid}\b",
                match_field="message", category=concept.category, severity=concept.severity,
                event_type=concept.event_type, mitre_technique=_line_mitre(line) or mitre or concept.mitre,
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


def _iocs(text: str, fallback: Optional[Concept], mitre: Optional[str]) -> List[PatternDraft]:
    drafts: List[PatternDraft] = []
    for line in text.splitlines():
        defanged = "[.]" in line or "hxxp" in line.lower()
        prose = _URL.sub(" ", line)  # judge the sentence, not words inside the URLs it contains
        if not defanged and (not _IOC_CONTEXT.search(prose) or _CITATION.search(line)):
            continue
        concept = _concept_for(line, fallback) or CONCEPTS_BY_KEY["C2_BEACON"]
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
                category=concept.category, severity="HIGH", event_type=concept.event_type,
                mitre_technique=_line_mitre(line) or mitre or concept.mitre,
                rationale=f"Indicator of compromise ({label}) named in the document.",
                evidence=normalize_space(line)[:500], prior_confidence=0.8))
    return drafts


def _thresholds(text: str, fallback: Optional[Concept], mitre: Optional[str]) -> List[PatternDraft]:
    drafts: List[PatternDraft] = []
    for m in _THRESHOLD.finditer(text):
        count = int(m.group(1))
        noun = m.group(3).lower()
        window = int(m.group(4) or 1) * _UNIT_SECONDS.get(m.group(5).lower(), 60)
        if not (2 <= count <= 5000 and 1 <= window <= 86400):
            continue
        sentence = _sentence_at(text, m.start())
        if noun in ("login", "logon", "authentication", "auth", "password"):
            concept, selector, fld = (CONCEPTS_BY_KEY["CREDENTIAL_STUFFING"],
                                      r"^(?:401|429) (?:\w+ )?\S*(?:login|signin|logon|auth)", "request")
        elif noun in ("404", "scan", "probe"):
            concept, selector, fld = CONCEPTS_BY_KEY["WEB_SCANNER"], r"\b404\b", "status"
        elif noun == "request" and (m.group(2) or "").lower() in ("rejected", "refused", "forbidden", "denied", "blocked"):
            concept = _concept_for(sentence, fallback) or CONCEPTS_BY_KEY["WEB_SCANNER"]
            selector, fld = r"\b4\d\d\b", "status"
        elif noun == "error":
            concept, selector, fld = (_concept_for(sentence, fallback) or CONCEPTS_BY_KEY["WEB_SCANNER"]), r"\b5\d\d\b", "status"
        else:
            concept, selector, fld = (_concept_for(sentence, fallback) or CONCEPTS_BY_KEY["BOT_SCRAPING"]), r".", "any"
        drafts.append(PatternDraft(
            kind="THRESHOLD", name=f"{count} {noun} events in {window}s from one source", pattern=selector,
            match_field=fld, category=concept.category, severity=concept.severity, event_type=concept.event_type,
            mitre_technique=_line_mitre(sentence) or mitre or concept.mitre,
            threshold_count=count, threshold_window_seconds=window,
            rationale="Numeric threshold stated in the document.", evidence=sentence[:500], prior_confidence=0.7))
    return drafts


def _sentence_at(text: str, pos: int) -> str:
    start = max(text.rfind(".", 0, pos), text.rfind("\n", 0, pos)) + 1
    end_candidates = [i for i in (text.find(".", pos), text.find("\n", pos)) if i != -1]
    end = min(end_candidates) if end_candidates else len(text)
    return normalize_space(text[start:end + 1])


def _watch_items(text: str, fallback: Optional[Concept], mitre: Optional[str]) -> List[PatternDraft]:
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
            concept = _concept_for(line, fallback)
            if concept is None:
                continue
            item = normalize_space(bullet.group(1))
            drafts.append(PatternDraft(
                kind="WATCH", name=f"Watch: {item[:80]}", pattern=item[:600], category=concept.category,
                severity=concept.severity, event_type=concept.event_type,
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


def extract_patterns(title: str, text: str, max_patterns: int = 80) -> List[PatternDraft]:
    """Deterministic detection-engineering pass over one document."""
    full = f"{title}\n{text}"
    concepts = detect_concepts(full)
    primary = concepts[0][0] if concepts else None
    mitre = _primary_mitre(full)
    drafts: List[PatternDraft] = []
    for concept, hits in concepts[:4]:
        evidence = f"'{title}' discusses {concept.label.lower()} ({hits} mention{'s' if hits != 1 else ''})."
        drafts.extend(_from_concept(concept, mitre, evidence))
    drafts.extend(_literal_signatures(text, primary, mitre))
    drafts.extend(_iocs(text, primary, mitre))
    drafts.extend(_thresholds(text, primary, mitre))
    drafts.extend(_watch_items(text, primary, mitre))
    out = dedupe(drafts)
    order = {"IOC": 0, "SIGNATURE": 1, "THRESHOLD": 2, "WATCH": 3}
    out.sort(key=lambda d: (order.get(d.kind, 9), -d.prior_confidence))
    return out[:max_patterns]
