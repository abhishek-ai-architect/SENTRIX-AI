"""Agent outputs are mapped onto the AGENTS.md schemas whatever shape the model answers in."""
from app.ai.workflows.normalize import normalize_investigation, normalize_plan, normalize_triage

STATE = {
    "incident_title": "SQL injection from 192.0.2.18",
    "events": [{"source_ip": "192.0.2.18", "destination_ip": "10.0.3.50",
                "payload": {"host": "shop.sentrix.lab", "path": "/api/products", "query": "id=1+AND+SLEEP(5)",
                            "user_agent": "sqlmap/1.8"}}] * 3,
    "learned_detections": [{"name": "SQL injection tool user agent", "mitre_technique": "T1190"}],
}


def test_triage_reads_nested_confidence_and_technique():
    # the shape openai/gpt-5.4-nano actually returned
    raw = {"severity": "HIGH", "confidence": {"overall": 0.86, "rationale": "..."},
           "mitre_attack": {"technique_id": "T1190", "technique_name": "Exploit Public-Facing Application"},
           "triage_summary": "Multiple SQL injection probes from 192.0.2.18."}
    t = normalize_triage(raw, STATE)
    assert t["confidence_score"] == 0.86 and t["mitre_technique_id"] == "T1190" and t["severity"] == "HIGH"
    assert normalize_triage({"confidence": "92%"}, STATE)["confidence_score"] == 0.92
    empty = normalize_triage({}, STATE)
    assert "192.0.2.18" in empty["triage_summary"] and empty["mitre_technique_id"] == "T1190"


def test_investigation_finds_nested_hypotheses_and_gap_objects():
    raw = {"incident_summary": {"primary_hypotheses": [
        {"hypothesis": "Automated sqlmap scan", "likelihood": "high", "evidence": ["sqlmap/1.8 user agent"]}]},
        "assumptions_and_gaps": [{"gap": "No DB audit logs", "recommendation": "..."}]}
    inv = normalize_investigation(raw, STATE)
    assert inv["hypotheses"][0]["title"] == "Automated sqlmap scan"
    assert inv["hypotheses"][0]["confidence"] == 0.85
    assert inv["hypotheses"][0]["supporting_evidence"] == ["sqlmap/1.8 user agent"]
    assert inv["identified_gaps"] == ["No DB audit logs"]


def test_investigation_without_hypotheses_is_grounded_in_the_incident():
    inv = normalize_investigation({"incident_summary": {"primary_hypotheses": []}}, STATE)
    assert "192.0.2.18" in inv["hypotheses"][0]["title"] and "/api/products" in inv["hypotheses"][0]["title"]
    assert "SQL injection" in inv["hypotheses"][0]["title"]


def test_plan_maps_variant_keys_and_fills_missing_phases():
    raw = {"recovery_recommendations": [{"id": "R-1", "action": "Before restoring full service, perform regression testing"}],
           "containment": [{"title": "Block source IP", "target": "192.0.2.18", "risk": "low"}]}
    plan = normalize_plan(raw, STATE)
    c, e, r = plan["containment_steps"], plan["eradication_steps"], plan["recovery_steps"]
    assert c[0]["action"] == "BLOCK_SOURCE_IP" and c[0]["target"] == "192.0.2.18" and c[0]["risk_level"] == "LOW"
    assert r[0]["description"].startswith("Before restoring full service")
    assert e and e[0]["target"] == "/api/products"  # grounded fallback for the missing phase
    assert all(s["requires_human_approval"] for s in c + e + r)
    assert [s["step"] for s in c + e + r] == list(range(1, len(c + e + r) + 1))


def test_an_empty_answer_still_gives_a_targeted_plan():
    plan = normalize_plan({}, STATE)
    assert plan["containment_steps"][0]["target"] == "192.0.2.18"
    assert any(s["target"] == "/api/products" for s in plan["containment_steps"] + plan["eradication_steps"])
