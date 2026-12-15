"""Threat-pattern learning: extraction, validation, live matching and the feedback maths."""
import re

import pytest

from app.knowledge.default_docs import DEFAULT_KNOWLEDGE_DOCUMENTS
from app.learning.extractor import PatternDraft, extract_patterns
from app.learning.llm import parse_llm_detections
from app.learning.matcher import PatternMatcher, confidence
from app.learning.normalize import record_fields
from app.learning.validation import validate, validate_all
from app.weblogs.generator import WebTrafficGenerator
from tests.emulation_support import SEED_EMULATIONS, attack_records, seed_records


def _rows(drafts, prefix="p"):
    return [{**d.__dict__, "id": f"{prefix}{i}", "status": "ACTIVE", "true_positives": 0, "false_positives": 0}
            for i, d in enumerate(drafts)]


def learn(*docs):
    rows = []
    for n, (title, text) in enumerate(docs):
        accepted, _ = validate_all(extract_patterns(title, text))
        rows += _rows(accepted, prefix=f"d{n}-")
    m = PatternMatcher()
    m.load(rows)
    return m


def seeded_docs():
    return [(d["title"], d["content"]) for d in DEFAULT_KNOWLEDGE_DOCUMENTS]


def replay(m, threat_key, n=200, seed=9, step=0.2, own=False):
    """Share of the threat's seed-emulation attack records the matcher flags (``own``: by
    patterns linked to that threat)."""
    records = attack_records(threat_key, "WEB", count=n, seed=seed)
    hits = 0
    for i, r in enumerate(records):
        dets = m.match(record_fields(r), source=r["client_ip"], now=i * step)
        if dets and (not own or any(d.threat_key == threat_key for d in dets)):
            hits += 1
    return hits / len(records)


def test_seeded_brute_force_document_yields_threshold_signatures_and_watchlist():
    doc = next(d for d in DEFAULT_KNOWLEDGE_DOCUMENTS if d["id"] == "doc_mitre_t1110")
    drafts = extract_patterns(doc["title"], doc["content"])
    kinds = {d.kind for d in drafts}
    assert {"SIGNATURE", "THRESHOLD", "WATCH"} <= kinds
    assert any("4625" in d.name for d in drafts)
    assert all(d.event_type == "AUTH_FAILURE" for d in drafts if d.kind != "WATCH")
    watch = [d.pattern for d in drafts if d.kind == "WATCH"]
    assert any("different usernames" in w for w in watch)  # the document's own indicator list


def test_document_specific_evidence_iocs_thresholds_and_quoted_payloads():
    text = """Threat report: credential stuffing campaign
Detection Indicators:
- More than 20 failed login attempts within 2 minutes from one address.
- Requests carrying `X-Forwarded-For: 127.0.0.1` spoofing.
The attacker infrastructure includes 45.155.205[.]12 and evil-c2[.]xyz; the internal target 10.0.1.15 is not an IOC.
Payload hash 44d88612fea8a8f36de82e1278abb02f was seen on the bastion.
"""
    drafts = extract_patterns("Stuffing report", text)
    iocs = {d.pattern for d in drafts if d.kind == "IOC"}
    assert "45.155.205.12" in iocs and "evil-c2.xyz" in iocs and "10.0.1.15" not in iocs
    thresholds = [d for d in drafts if d.kind == "THRESHOLD" and d.threshold_count == 20]
    assert thresholds and thresholds[0].threshold_window_seconds == 120
    quoted = [d for d in drafts if d.kind == "SIGNATURE" and d.name.startswith("Quoted indicator")]
    assert quoted and re.search(quoted[0].pattern, "x-forwarded-for: 127.0.0.1")


def test_validation_rejects_unsafe_or_noisy_detections():
    base = dict(category="INITIAL_ACCESS", severity="HIGH", event_type="WEB_EXPLOIT")
    assert not validate(PatternDraft(kind="SIGNATURE", name="x", pattern="(a+)+$", **base)).ok
    assert not validate(PatternDraft(kind="SIGNATURE", name="x", pattern="([", **base)).ok
    assert not validate(PatternDraft(kind="SIGNATURE", name="x", pattern="a*", **base)).ok
    noisy = validate(PatternDraft(kind="SIGNATURE", name="x", pattern=r"/api/", match_field="path", **base))
    assert not noisy.ok and "known-good" in noisy.reason
    assert validate(PatternDraft(kind="SIGNATURE", name="x", pattern=r"<\s*script", match_field="query", **base)).ok
    # Thresholds select broad traffic on purpose.
    assert validate(PatternDraft(kind="THRESHOLD", name="x", pattern=".", threshold_count=40,
                                 threshold_window_seconds=10, **base)).ok


def test_seeded_knowledge_detects_its_attacks_and_stays_quiet_on_shoppers():
    m = learn(*seeded_docs())
    assert replay(m, "SQL_INJECTION", own=True) == 1.0
    # The seeded corpus covers network port scans (T1046), not web vulnerability scanners.
    assert replay(m, "WEB_SCANNER") == 0.0
    assert replay(m, "CREDENTIAL_STUFFING") > 0.8  # thresholds need a few attempts per source
    gen = WebTrafficGenerator(seed=77)
    benign = [gen.baseline() for _ in range(3000)]
    false_alarms = sum(1 for i, r in enumerate(benign) if m.match(record_fields(r), source=r["client_ip"], now=i * 0.02))
    assert false_alarms / len(benign) < 0.005
    # An outage is not an attack, and nothing learned should call it one.
    outage = seed_records("UPSTREAM_OUTAGE")
    assert sum(1 for i, r in enumerate(outage) if m.match(record_fields(r), source=r["client_ip"], now=i * 0.2)) \
        / len(outage) < 0.05


def test_learning_a_new_document_closes_a_detection_gap():
    before = learn(*seeded_docs())
    assert replay(before, "XSS") == 0.0  # nothing in the seeded corpus covers XSS
    xss = ("Cross-site scripting playbook",
           "Reflected cross-site scripting (XSS) injects <script> tags or javascript: URIs into search "
           "parameters; stored XSS hides onerror= handlers in reviews.")
    after = learn(*seeded_docs(), xss)
    assert replay(after, "XSS", own=True) == 1.0


def test_web_scanner_is_learned_from_a_web_scanning_document_not_a_port_scan_one():
    port_scan = ("Port scanning", "Nmap SYN port scan (T1046) sweeps the subnet for exposed services.")
    assert replay(learn(port_scan), "WEB_SCANNER") == 0.0
    web = ("Web vulnerability scanning", "Vulnerability scanners such as Nikto, Nuclei and gobuster "
           "perform forced browsing for /.env, /.git/config and /wp-admin (T1595).")
    assert replay(learn(web), "WEB_SCANNER", own=True) == 1.0


def test_learned_patterns_are_linked_to_the_threat_they_detect():
    """Simulators offer a threat once patterns linked to it exist (``threat_coverage``)."""
    known = set()
    for title, text in seeded_docs():
        accepted, _ = validate_all(extract_patterns(title, text))
        assert all(d.threat_key for d in accepted)
        known |= {d.threat_key for d in accepted}
    # Seeded MITRE docs cover brute force, port scans, SQLi and C2 beaconing; nothing about
    # sudo exploits, DNS tunnelling or XSS is seeded, so those threats are not offered.
    assert {"CREDENTIAL_STUFFING", "NETWORK_SCAN", "SQL_INJECTION", "C2_BEACON"} <= known
    assert not known & {"PRIVILEGE_ESCALATION", "EXFILTRATION", "XSS"}


def test_learned_event_signatures_flag_simulated_host_telemetry():
    from types import SimpleNamespace

    from app.events.simulator import AttackSimulator
    from app.learning.normalize import event_fields

    docs = [("Sudo exploit", "Privilege escalation via sudo heap overflow CVE-2021-3156 (Baron Samedit), T1068."),
            ("DNS tunnelling", "Exfiltration over DNS tunnelling uses high volumes of TXT queries (T1048)."),
            ("Port scans", "Nmap SYN stealth port scan sweeps (T1046).")]
    m = learn(*docs)
    for key in ("PRIVILEGE_ESCALATION", "EXFILTRATION", "NETWORK_SCAN"):
        threat = {"key": key, "mitre_technique": None}
        for r in attack_records(key, "EVENT", count=20)[:5]:
            ev = AttackSimulator.to_event(r, threat)
            dets = m.match(event_fields(SimpleNamespace(signature_name=ev.signature_name, payload_json=ev.payload_json,
                                                       source_ip=ev.source_ip, destination_ip=ev.destination_ip)))
            assert any(d.threat_key == key for d in dets), key


def test_threshold_fires_per_source_once_over_the_limit():
    m = learn(("Brute force", "Brute force: alert on 5 failed login attempts within 60 seconds."))
    fields = record_fields({"path": "/api/auth/login", "status": 401, "message": "Invalid credentials"})
    fired = [bool(m.match(fields, source="203.0.113.9", now=float(i))) for i in range(7)]
    assert fired == [False, False, False, False, True, True, True]
    # A different source has its own window; old attempts age out.
    assert not m.match(fields, source="203.0.113.10", now=7.0)
    assert not m.match(fields, source="203.0.113.9", now=500.0)


def test_duplicate_patterns_from_several_documents_match_once():
    doc = ("SQL injection", "SQL injection with UNION SELECT and sqlmap. SQL injection again.")
    m = learn(doc, doc)
    dets = m.match(record_fields({"query": "q=1 union select null", "user_agent": "sqlmap/1.8"}))
    assert len({d.name for d in dets}) == len(dets)


def test_watchlist_prefers_the_incident_technique():
    m = learn(*seeded_docs())
    items = m.watchlist("T1110.004", "CREDENTIAL_ACCESS")
    assert items and all((w["mitre_technique"] or "").startswith("T1110") for w in items)


def test_confidence_moves_with_analyst_verdicts():
    assert confidence(0.6, 0, 0) == 0.6
    assert confidence(0.6, 5, 0) > 0.8
    assert confidence(0.6, 0, 6) < 0.3
    assert confidence(0.6, 3, 3) == pytest.approx(0.54, abs=0.01)


def test_llm_detections_are_parsed_strictly():
    payload = {"detections": [
        {"kind": "SIGNATURE", "name": "Log4Shell", "pattern": r"\$\{jndi:", "field": "any",
         "concept": "PATH_TRAVERSAL", "mitre": "T1190", "severity": "CRITICAL"},
        {"kind": "SIGNATURE", "name": "made-up concept", "pattern": "x", "concept": "TIME_TRAVEL"},
        {"kind": "BOGUS", "pattern": "y", "concept": "XSS"},
        "not an object",
    ]}
    drafts = parse_llm_detections(payload, "llm:test")
    assert [d.name for d in drafts] == ["Log4Shell"]
    assert drafts[0].learned_by == "llm:test" and validate(drafts[0]).ok
    with pytest.raises(ValueError):
        parse_llm_detections({"detections": "nope"}, "llm:test")


def test_every_seed_web_emulation_is_detectable_from_its_catalogue_entry():
    from app.threats.catalog import current
    catalog = current()
    texts = [(c.label, f"{c.label}. " + c.triggers.replace("\\", " ").replace("|", " ")) for c in catalog.detectable]
    m = learn(*texts)
    for key, surface in SEED_EMULATIONS:
        if surface == "WEB" and catalog.by_key[key].kind == "ATTACK":
            assert replay(m, key, n=300, own=True) > 0.5, key


def test_rejected_request_thresholds_and_encoded_literals_are_learned():
    text = """Path traversal playbook (T1190).
Detection Indicators:
- More than 10 rejected requests within 1 minute from one source against the download endpoint.
- Encoded traversal such as `..%2f..%2fetc` in the file parameter.
"""
    drafts = extract_patterns("Path traversal", text)
    th = [d for d in drafts if d.kind == "THRESHOLD" and d.threshold_count == 10]
    assert th and th[0].threshold_window_seconds == 60 and th[0].pattern == r"\b4\d\d\b"
    quoted = [d for d in drafts if d.name.startswith("Quoted indicator")]
    m = PatternMatcher()
    m.load(_rows(quoted))
    assert m.match(record_fields({"query": "file=..%2F..%2Fetc%2Fpasswd"}))


def test_citation_urls_are_not_learned_as_iocs():
    text = """Phishing indicators are summarised in the APWG report.
Available at http://docs.apwg.org/reports/apwg_trends_report_q4_2014.pdf (accessed 2024).
Malicious C2 domain observed: update-check[.]top
[5]. Why logging can help attackers hide, https://apiacademy.co/2020/04/why-logging-helps-attackers-hide/.
The attacker-controlled server 45.155.205.12 received the stolen data.
"""
    iocs = {d.pattern for d in extract_patterns("Phishing research", text) if d.kind == "IOC"}
    assert iocs == {"update-check.top", "45.155.205.12"}


def test_llm_prompt_offers_every_learnable_threat_type():
    from app.learning.llm import system_prompt
    from app.threats.catalog import current

    prompt = system_prompt()
    for key in current().keys():
        assert key in prompt
    assert {"NETWORK_SCAN", "PRIVILEGE_ESCALATION"} <= set(current().keys())
    drafts = parse_llm_detections({"detections": [
        {"kind": "SIGNATURE", "name": "Baron Samedit", "pattern": r"cve-2021-3156", "field": "message",
         "concept": "PRIVILEGE_ESCALATION", "evidence": "CVE-2021-3156"},
        {"kind": "SIGNATURE", "name": "SYN sweep", "pattern": r"\bsyn_stealth\b", "field": "message",
         "concept": "NETWORK_SCAN", "evidence": "SYN stealth scan"}]}, learned_by="test")
    assert {d.event_type for d in drafts} == {"PRIVILEGE_ESCALATION", "PORT_SCAN"}
