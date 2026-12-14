"""Entity & relationship extraction for the knowledge graph (LightRAG "extract" stage).

Two extractors produce the same structure:

* ``LLM``       – the active provider from Settings > AI Models, prompted per chunk for
                  strict JSON (entities + relationships), like LightRAG's extraction prompt.
* ``heuristic`` – deterministic security-domain extractor (regex + curated lexicon +
                  sentence co-occurrence).  Used when no provider is active, when the
                  provider fails, and *always* merged in for exact identifiers
                  (CVE, ATT&CK IDs, IOCs) that LLMs frequently drop.
"""
from __future__ import annotations

import asyncio
import ipaddress
import itertools
import json
import logging
import re
from collections import Counter
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

from app.rag.chunker import split_sentences

logger = logging.getLogger("sentrix.rag.extraction")

HEURISTIC_EXTRACTOR = "heuristic:sentrix-security-v1"

ENTITY_TYPES = (
    "THREAT_ACTOR", "MALWARE", "TOOL", "TECHNIQUE", "TACTIC", "ATTACK_PATTERN",
    "VULNERABILITY", "INDICATOR", "PROTOCOL", "MITIGATION", "ASSET", "ORGANIZATION",
    "FRAMEWORK", "SOFTWARE", "CONCEPT",
)
_MAX_DESC = 400


@dataclass
class ExtractedEntity:
    name: str
    entity_type: str
    description: str


@dataclass
class ExtractedRelation:
    source: str
    target: str
    keywords: str
    description: str
    weight: float = 1.0


@dataclass
class ChunkExtraction:
    entities: List[ExtractedEntity] = field(default_factory=list)
    relations: List[ExtractedRelation] = field(default_factory=list)
    method: str = HEURISTIC_EXTRACTOR


# ---------------------------------------------------------------- normalization
def normalize_entity_key(name: str) -> str:
    key = re.sub(r"\s+", " ", name.strip().strip("\"'`“”‘’.,;:()[]")).lower()
    return key


def canonical_name(name: str) -> str:
    name = re.sub(r"\s+", " ", name.strip().strip("\"'`“”‘’.,;:()[]"))
    if re.fullmatch(r"t\d{4}(\.\d{3})?", name, re.IGNORECASE):
        return name.upper()
    if re.fullmatch(r"(cve|cwe)-\d+(-\d+)?", name, re.IGNORECASE):
        return name.upper()
    return name


def _trim(text: str, limit: int = _MAX_DESC) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1].rsplit(" ", 1)[0] + "…"


# ---------------------------------------------------------------- lexicon
_TACTICS = [
    "Reconnaissance", "Resource Development", "Initial Access", "Execution", "Persistence",
    "Privilege Escalation", "Defense Evasion", "Credential Access", "Discovery",
    "Lateral Movement", "Collection", "Command and Control", "Exfiltration", "Impact",
]
_THREAT_ACTORS = [
    "Lazarus Group", "Fancy Bear", "Cozy Bear", "Sandworm", "Scattered Spider", "Volt Typhoon",
    "Salt Typhoon", "Kimsuky", "Turla", "Wizard Spider", "LAPSUS$", "Charming Kitten",
    "MuddyWater", "OilRig", "Equation Group", "Carbanak", "Evil Corp", "TA505", "Midnight Blizzard",
]
_MALWARE = [
    "LockBit", "BlackCat", "ALPHV", "Akira", "Conti", "Ryuk", "REvil", "Emotet", "TrickBot",
    "QakBot", "Qbot", "IcedID", "Rhysida", "Black Basta", "Clop", "Cl0p", "Royal", "Medusa",
    "Raspberry Robin", "AsyncRAT", "Remcos", "njRAT", "Agent Tesla", "RedLine", "Lumma",
    "LummaC2", "Vidar", "WannaCry", "NotPetya", "Stuxnet", "DarkGate", "Pikabot", "SocGholish",
    "BumbleBee", "Gootloader", "Hive", "Play ransomware", "BlackSuit", "8Base", "Industroyer",
]
_TOOLS = [
    "Cobalt Strike", "Mimikatz", "BloodHound", "SharpHound", "PsExec", "Metasploit", "Sliver",
    "Brute Ratel", "Impacket", "Rubeus", "AdFind", "Rclone", "AnyDesk", "ngrok", "Nmap",
    "Masscan", "Hydra", "Responder", "CrackMapExec", "NetExec", "Chisel", "PowerShell Empire",
    "LaZagne", "ProcDump", "WinSCP", "fail2ban", "YARA", "Sigma", "Suricata", "Zeek", "Wireshark",
]
_PROTOCOLS = [
    "SSH", "RDP", "SMB", "HTTP", "HTTPS", "DNS", "Kerberos", "LDAP", "NTLM", "TLS", "FTP",
    "SMTP", "WinRM", "VPN", "ICMP", "SNMP", "TCP", "UDP",
]
_MITIGATIONS = [
    "multi-factor authentication", "web application firewall", "network segmentation",
    "least privilege", "parameterized queries", "rate limiting", "account lockout",
    "immutable backups", "application allowlisting", "patch management", "zero trust",
    "security group", "egress filtering", "credential rotation",
]
_CONTROL_ACRONYMS = ["MFA", "WAF", "EDR", "MDR", "SIEM", "XDR", "DLP", "IDS", "IPS", "SOAR"]
_ATTACK_PATTERNS = [
    "brute force", "credential stuffing", "password spraying", "password guessing",
    "sql injection", "phishing", "spearphishing", "ransomware", "lateral movement",
    "privilege escalation", "data exfiltration", "beaconing", "port scan", "port scanning",
    "command injection", "cross-site scripting", "ssrf", "supply chain attack",
    "pass-the-hash", "kerberoasting", "golden ticket", "dll sideloading", "living off the land",
    "business email compromise", "watering hole", "drive-by compromise", "denial of service",
    "ddos", "credential dumping", "token theft", "session hijacking", "c2", "zero-day",
]
_ORGS = ["MITRE", "NIST", "CISA", "FBI", "NSA", "ENISA", "Microsoft", "Mandiant", "CrowdStrike",
         "Palo Alto Networks", "Cisco Talos", "Google", "AWS", "Okta", "Fortinet", "Ivanti"]


def _lexicon_pattern(terms: Iterable[str]) -> re.Pattern:
    escaped = sorted((re.escape(t) for t in terms), key=len, reverse=True)
    return re.compile(r"(?<![\w-])(" + "|".join(escaped) + r")(?![\w-])", re.IGNORECASE)


# Match modes: "any" = case-insensitive; "capital" = first letter must be uppercase (proper
# nouns such as "Hive", "Royal", "Impact" that are also ordinary words); "upper" = the
# mention must be written in upper case (acronyms such as "IDS" vs "user ids").
_LEXICONS: List[Tuple[str, re.Pattern, str]] = [
    ("TACTIC", _lexicon_pattern(_TACTICS), "capital"),
    ("THREAT_ACTOR", _lexicon_pattern(_THREAT_ACTORS), "capital"),
    ("MALWARE", _lexicon_pattern(_MALWARE), "capital"),
    ("TOOL", _lexicon_pattern(_TOOLS), "any"),
    ("PROTOCOL", _lexicon_pattern(_PROTOCOLS), "upper"),
    ("MITIGATION", _lexicon_pattern(_MITIGATIONS), "any"),
    ("MITIGATION", _lexicon_pattern(_CONTROL_ACRONYMS), "upper"),
    ("ATTACK_PATTERN", _lexicon_pattern(_ATTACK_PATTERNS), "any"),
    ("ORGANIZATION", _lexicon_pattern(_ORGS), "capital"),
]
_CANONICAL = {t.lower(): t for t in
              _TACTICS + _THREAT_ACTORS + _MALWARE + _TOOLS + _PROTOCOLS + _ORGS + _CONTROL_ACRONYMS}
_CANONICAL.update({t.lower(): t.title() if t.islower() else t for t in _ATTACK_PATTERNS + _MITIGATIONS})
_CANONICAL.update({"c2": "C2", "ssrf": "SSRF", "ddos": "DDoS", "sql injection": "SQL Injection",
                   "c2 server": "C2 server"})

_REGEXES: List[Tuple[str, re.Pattern]] = [
    ("TECHNIQUE", re.compile(r"\bT\d{4}(?:\.\d{3})?\b")),
    ("VULNERABILITY", re.compile(r"\bCVE-\d{4}-\d{4,7}\b", re.IGNORECASE)),
    ("VULNERABILITY", re.compile(r"\bCWE-\d{1,4}\b", re.IGNORECASE)),
    ("THREAT_ACTOR", re.compile(r"\b(?:APT ?\d{1,3}|FIN\d{1,2}|UNC\d{3,5}|TA\d{3,4}|Storm-\d{4}|DEV-\d{4})\b")),
    ("FRAMEWORK", re.compile(r"\bNIST (?:SP )?\d{3}-\d{1,3}(?:r\d| Rev(?:ision)? ?\d)?\b", re.IGNORECASE)),
    ("FRAMEWORK", re.compile(r"\bMITRE ATT&CK\b|\bCyber Kill Chain\b|\bISO/?IEC 27001\b", re.IGNORECASE)),
    ("INDICATOR", re.compile(r"\b[a-fA-F0-9]{64}\b|\b[a-fA-F0-9]{40}\b|\b[a-fA-F0-9]{32}\b")),
    ("INDICATOR", re.compile(r"\bhttps?://[^\s<>\"')\]]+", re.IGNORECASE)),
    ("ASSET", re.compile(r"\bEvent ID \d{4}\b", re.IGNORECASE)),
]
_IPV4 = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}(?:/\d{1,2})?\b")
_DOMAIN = re.compile(
    r"\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|net|org|io|ru|cn|xyz|top|info|biz|"
    r"onion|cc|tk|online|site|club|live|me|co|us|uk|de|su|pw|app|dev|cloud)\b",
    re.IGNORECASE,
)
_TITLE_PHRASE = re.compile(r"\b([A-Z][a-zA-Z0-9]+(?:[ -][A-Z][a-zA-Z0-9]+){1,3})\b")
_PHRASE_STOP = {"The", "This", "That", "These", "Those", "A", "An", "In", "On", "For", "If",
                "When", "All", "Step", "Phase", "Do", "And", "Or", "To", "Of", "With", "By"}
_RELATION_VERBS = [
    ("exploit", "exploits"), ("use", "uses"), ("leverag", "leverages"), ("deploy", "deploys"),
    ("target", "targets"), ("mitigat", "mitigates"), ("detect", "detects"), ("block", "blocks"),
    ("prevent", "prevents"), ("drop", "drops"), ("encrypt", "encrypts"), ("exfiltrat", "exfiltrates"),
    ("attribut", "attributed to"), ("associat", "associated with"), ("deliver", "delivers"),
    ("communicat", "communicates with"), ("scan", "scans"), ("isolat", "isolates"),
    ("revok", "revokes"), ("contain", "contains"), ("indicat", "indicates"), ("abus", "abuses"),
]


def _refang(text: str) -> str:
    return text.replace("[.]", ".").replace("(.)", ".").replace("hxxp", "http").replace("[:]", ":")


def _find_mentions(text: str, doc_phrases: Optional[set] = None) -> List[Tuple[str, str, int]]:
    """Return (canonical name, type, position) for every entity mention in ``text``."""
    text = _refang(text)
    found: List[Tuple[str, str, int]] = []
    for etype, pattern, mode in _LEXICONS:
        for m in pattern.finditer(text):
            raw = m.group(1)
            if mode == "capital" and not raw[0].isupper():
                continue
            if mode == "upper" and raw != raw.upper():
                continue
            found.append((_CANONICAL.get(raw.lower(), raw), etype, m.start()))
    for etype, pattern in _REGEXES:
        for m in pattern.finditer(text):
            found.append((canonical_name(m.group(0)), etype, m.start()))
    for m in _IPV4.finditer(text):
        try:
            ipaddress.ip_network(m.group(0), strict=False)
        except ValueError:
            continue
        found.append((m.group(0), "INDICATOR", m.start()))
    for m in _DOMAIN.finditer(text):
        value = m.group(0).lower()
        if value.count(".") >= 1 and not re.match(r"^(e\.g|i\.e)\.", value):
            found.append((value, "INDICATOR", m.start()))
    if doc_phrases:
        for m in _TITLE_PHRASE.finditer(text):
            phrase = m.group(1)
            if phrase in doc_phrases:
                found.append((phrase, "CONCEPT", m.start()))
    # Drop mentions fully contained in a longer mention at the same position (e.g. "HTTP" in URL)
    found.sort(key=lambda f: (f[2], -len(f[0])))
    result: List[Tuple[str, str, int]] = []
    last_end = -1
    for name, etype, pos in found:
        if pos < last_end:
            continue
        result.append((name, etype, pos))
        last_end = max(last_end, pos + len(name))
    return result


def recurring_title_phrases(texts: Sequence[str], min_count: int = 2) -> set:
    """Title-Case multi-word phrases that recur across the document (generic concepts)."""
    counter: Counter = Counter()
    for text in texts:
        for m in _TITLE_PHRASE.finditer(text):
            phrase = m.group(1)
            if phrase.split(" ")[0] in _PHRASE_STOP or len(phrase) > 60:
                continue
            counter[phrase] += 1
    known = set(_CANONICAL.values())
    return {p for p, n in counter.items() if n >= min_count and p not in known}


def heuristic_extract(chunk_text: str, doc_phrases: Optional[set] = None) -> ChunkExtraction:
    result = ChunkExtraction(method=HEURISTIC_EXTRACTOR)
    entities: Dict[str, ExtractedEntity] = {}
    relations: Dict[Tuple[str, str], ExtractedRelation] = {}
    for sentence in split_sentences(chunk_text.replace("\n", " ")):
        mentions = _find_mentions(sentence, doc_phrases)
        names_in_sentence: List[str] = []
        for name, etype, _ in mentions:
            key = normalize_entity_key(name)
            if key not in entities:
                entities[key] = ExtractedEntity(name=name, entity_type=etype, description=_trim(sentence))
            if name not in names_in_sentence:
                names_in_sentence.append(name)
        lowered = sentence.lower()
        verbs = [label for stem, label in _RELATION_VERBS if stem in lowered]
        keywords = ", ".join(verbs[:3]) if verbs else "co-occurs with"
        for a, b in itertools.combinations(names_in_sentence[:6], 2):
            ka, kb = normalize_entity_key(a), normalize_entity_key(b)
            if ka == kb:
                continue
            pair = tuple(sorted((ka, kb)))
            if pair in relations:
                relations[pair].weight += 1.0
            else:
                relations[pair] = ExtractedRelation(
                    source=a, target=b, keywords=keywords, description=_trim(sentence), weight=1.0
                )
    result.entities = list(entities.values())
    result.relations = list(relations.values())
    return result


# ---------------------------------------------------------------- LLM extractor
_LLM_SYSTEM = (
    "You are a cyber threat intelligence analyst building a knowledge graph for a SOC. "
    "From the text, extract the security-relevant entities and the relationships between them. "
    f"Entity types: {', '.join(ENTITY_TYPES)}. "
    "Use the most specific canonical name (e.g. 'T1110.003', 'CVE-2024-3400', 'LockBit', "
    "'Cobalt Strike'). Each description must be one or two factual sentences grounded only in the text. "
    "Relationships connect two extracted entity names; keywords are 1-4 short high-level themes "
    "(e.g. 'credential access, mitigation'); strength is 1-10. "
    "Return strict JSON only: {\"entities\": [{\"name\": str, \"type\": str, \"description\": str}], "
    "\"relationships\": [{\"source\": str, \"target\": str, \"keywords\": str, "
    "\"description\": str, \"strength\": number}]}. "
    "Return at most 25 entities and 30 relationships. Do not invent facts."
)


def _parse_llm_payload(payload: dict) -> ChunkExtraction:
    out = ChunkExtraction()
    seen: Dict[str, ExtractedEntity] = {}
    for item in (payload.get("entities") or [])[:40]:
        if not isinstance(item, dict):
            continue
        name = canonical_name(str(item.get("name") or ""))
        if not name or len(name) > 120:
            continue
        etype = str(item.get("type") or item.get("entity_type") or "CONCEPT").upper().replace(" ", "_")
        if etype not in ENTITY_TYPES:
            etype = "CONCEPT"
        key = normalize_entity_key(name)
        if key and key not in seen:
            seen[key] = ExtractedEntity(name=name, entity_type=etype,
                                        description=_trim(str(item.get("description") or "")))
    for item in (payload.get("relationships") or payload.get("relations") or [])[:50]:
        if not isinstance(item, dict):
            continue
        src = canonical_name(str(item.get("source") or item.get("src") or ""))
        tgt = canonical_name(str(item.get("target") or item.get("tgt") or ""))
        if not src or not tgt or normalize_entity_key(src) == normalize_entity_key(tgt):
            continue
        for name in (src, tgt):  # LightRAG: relations may introduce endpoints implicitly
            key = normalize_entity_key(name)
            if key not in seen:
                seen[key] = ExtractedEntity(name=name, entity_type="CONCEPT", description="")
        try:
            strength = float(item.get("strength") or item.get("weight") or 1.0)
        except (TypeError, ValueError):
            strength = 1.0
        out.relations.append(ExtractedRelation(
            source=src, target=tgt,
            keywords=_trim(str(item.get("keywords") or "related to"), 160),
            description=_trim(str(item.get("description") or "")),
            weight=max(0.5, min(strength, 10.0)) / 5.0,
        ))
    out.entities = list(seen.values())
    return out


async def llm_extract(runtime, chunk_text: str, title: str) -> ChunkExtraction:
    """One provider call per chunk; raises on any failure so the caller can fall back."""
    from app.ai.llm_client import LLMClient
    from app.llm.runtime import complete

    messages = [
        {"role": "system", "content": _LLM_SYSTEM},
        {"role": "user", "content": f"Document: {title}\n\nText:\n{chunk_text}"},
    ]
    content, _ = await complete(runtime, messages, temperature=0.0, max_tokens=2048,
                                json_mode=True, num_retries=0)
    extracted = LLMClient.extract_json(content)
    if not extracted:
        raise ValueError("provider returned no JSON object")
    payload = json.loads(extracted)
    if not isinstance(payload, dict):
        raise ValueError("extraction payload is not an object")
    result = _parse_llm_payload(payload)
    result.method = f"llm:{runtime.label}"
    return result


def merge_extractions(primary: ChunkExtraction, secondary: ChunkExtraction,
                      strict_types: Sequence[str] = ("TECHNIQUE", "VULNERABILITY", "INDICATOR",
                                                     "THREAT_ACTOR", "MALWARE", "TOOL")) -> ChunkExtraction:
    """Union LLM output with the exact identifiers the heuristic pass found."""
    by_key = {normalize_entity_key(e.name): e for e in primary.entities}
    for entity in secondary.entities:
        key = normalize_entity_key(entity.name)
        if key not in by_key and entity.entity_type in strict_types:
            by_key[key] = entity
    pairs = {tuple(sorted((normalize_entity_key(r.source), normalize_entity_key(r.target))))
             for r in primary.relations}
    relations = list(primary.relations)
    for rel in secondary.relations:
        pair = tuple(sorted((normalize_entity_key(rel.source), normalize_entity_key(rel.target))))
        if pair not in pairs and pair[0] in by_key and pair[1] in by_key:
            relations.append(rel)
            pairs.add(pair)
    return ChunkExtraction(entities=list(by_key.values()), relations=relations, method=primary.method)


async def extract_chunks(
    chunk_texts: Sequence[str],
    title: str,
    runtime=None,
    concurrency: int = 4,
    progress_cb=None,
) -> Tuple[List[ChunkExtraction], str]:
    """Extract every chunk; LLM when ``runtime`` is usable, heuristic otherwise/on failure."""
    from app.llm.runtime import LLMCallError, breaker_open, record_failure

    doc_phrases = recurring_title_phrases(chunk_texts)
    results: List[Optional[ChunkExtraction]] = [None] * len(chunk_texts)
    llm_used = 0
    llm_failed = 0
    done = 0
    semaphore = asyncio.Semaphore(max(1, concurrency))
    lock = asyncio.Lock()

    async def run(index: int, text: str) -> None:
        nonlocal llm_used, llm_failed, done
        heuristic = heuristic_extract(text, doc_phrases)
        extraction = heuristic
        if runtime is not None:
            async with semaphore:
                # Checked inside the slot: a sibling chunk may have tripped the breaker while
                # this one was waiting, so queued chunks skip a dead provider immediately.
                if not breaker_open(runtime):
                    try:
                        llm_result = await llm_extract(runtime, text, title)
                        extraction = merge_extractions(llm_result, heuristic)
                        llm_used += 1
                    except LLMCallError as exc:
                        record_failure(runtime, exc.kind)
                        llm_failed += 1
                        logger.warning("LLM extraction failed for chunk %d (%s); using heuristic",
                                       index, exc.kind)
                    except Exception as exc:
                        llm_failed += 1
                        logger.warning("LLM extraction unusable for chunk %d (%s); using heuristic",
                                       index, exc.__class__.__name__)
        results[index] = extraction
        async with lock:
            done += 1
            if progress_cb:
                await progress_cb(done, len(chunk_texts))

    await asyncio.gather(*(run(i, t) for i, t in enumerate(chunk_texts)))
    if runtime is not None and llm_used:
        method = f"llm:{runtime.label}+{HEURISTIC_EXTRACTOR}"
        if llm_failed:
            method += f" ({llm_failed} chunk fallback)"
    else:
        method = HEURISTIC_EXTRACTOR
    return [r or ChunkExtraction() for r in results], method[:160]
