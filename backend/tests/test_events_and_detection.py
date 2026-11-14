import pytest
from app.detection.rules import DETECTION_RULES
from app.events.simulator import AttackSimulator


def test_attack_simulator_scenarios():
    events = AttackSimulator.generate_burst("BRUTE_FORCE", count=3)
    assert len(events) == 3
    for ev in events:
        assert ev.event_type == "AUTH_FAILURE"
        assert ev.protocol == "SSH"
        assert ev.is_simulated is True
        assert ev.severity == "HIGH"


def test_detection_rules_integrity():
    assert len(DETECTION_RULES) >= 6
    rule_ids = [r.rule_id for r in DETECTION_RULES]
    assert len(rule_ids) == len(set(rule_ids))  # All rule IDs unique
    for r in DETECTION_RULES:
        assert r.mitre_technique_id.startswith("T")
        assert r.threshold_count >= 1

