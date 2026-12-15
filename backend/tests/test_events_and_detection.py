import pytest
from app.detection.rules import DETECTION_RULES
from app.events.simulator import AttackSimulator


@pytest.mark.asyncio
async def test_attack_simulator_runs_approved_event_emulations():
    from tests.emulation_support import LocalPool, approved, seed_registry

    events = await AttackSimulator.generate_burst(approved("CREDENTIAL_STUFFING", "EVENT"), count=3, pool=LocalPool())
    assert len(events) == 3
    for ev in events:
        assert ev.event_type == "AUTH_FAILURE"
        assert ev.protocol == "SSH"
        assert ev.is_simulated is True
        assert ev.payload_json["emulation_id"] == "seed-CREDENTIAL_STUFFING-EVENT"
    scenarios = AttackSimulator.scenario_metadata(seed_registry().surface("EVENT").values())
    assert {s["key"] for s in scenarios} >= {"CREDENTIAL_STUFFING", "NETWORK_SCAN", "C2_BEACON"}


def test_learned_threats_get_their_own_correlation_rule():
    from types import SimpleNamespace

    from app.detection.engine import DetectionEngine
    from app.threats.catalog import Catalog, current, set_current

    previous = current()
    learned = {"key": "LDAP_INJECTION", "label": "LDAP injection", "name": "LDAP injection", "kind": "ATTACK",
               "category": "INITIAL_ACCESS", "mitre_technique": "T1190", "severity": "MEDIUM",
               "event_type": "LDAP_INJECTION", "triggers": ["ldap injection"]}
    try:
        set_current(Catalog.build([learned]))
        ev = SimpleNamespace(event_type="LDAP_INJECTION", protocol="HTTPS", severity="MEDIUM", payload_json={})
        rule = DetectionEngine._find_matching_rule(ev)
        assert rule.rule_id == "LEARNED-LDAP_INJECTION" and rule.name == "LDAP injection"
    finally:
        set_current(previous)


def test_detection_rules_integrity():
    assert len(DETECTION_RULES) >= 6
    rule_ids = [r.rule_id for r in DETECTION_RULES]
    assert len(rule_ids) == len(set(rule_ids))  # All rule IDs unique
    for r in DETECTION_RULES:
        assert r.mitre_technique_id.startswith("T")
        assert r.threshold_count >= 1

