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



class _Result:
    def __init__(self, value):
        self.value = value

    def scalar_one_or_none(self):
        return self.value

    def scalars(self):
        return self

    def first(self):
        return self.value

    def all(self):
        return self.value


class _FakeDb:
    """Just enough AsyncSession for DetectionEngine.process_event: no open incident, then the
    recent events of the same source and type."""

    def __init__(self, recent):
        self.results = [None, recent]
        self.added = []

    async def execute(self, _stmt):
        return _Result(self.results.pop(0))

    async def get(self, *_a):
        return None

    def add(self, obj):
        self.added.append(obj)

    async def flush(self):
        pass

    async def commit(self):
        pass


def _web_event(aggregated):
    from types import SimpleNamespace
    return SimpleNamespace(id="e1", event_type="AUTH_FAILURE", protocol="HTTPS", severity="HIGH",
                           source_ip="192.0.2.18", destination_ip="10.0.3.50", port=443,
                           payload_json={"aggregated_records": aggregated})


@pytest.mark.asyncio
async def test_first_burst_of_a_simulated_attack_opens_an_incident():
    """A single 20-line burst becomes one web-log event; it must still reach the rule threshold
    (web credential stuffing: 3), or the first simulated attack opens no incident and sends no alert email."""
    from app.detection.engine import DetectionEngine
    from app.models.incident import Incident

    ev = _web_event(20)
    db = _FakeDb([ev])
    inc = await DetectionEngine.process_event(db, ev)
    assert isinstance(inc, Incident) and inc.event_count == 20 and inc.severity == "HIGH"

    lone = _web_event(1)
    assert await DetectionEngine.process_event(_FakeDb([lone]), lone) is None  # one stray line stays quiet
