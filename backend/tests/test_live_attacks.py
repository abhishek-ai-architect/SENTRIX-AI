"""Live attack mode, learned-threat incident naming, IP intelligence and the email kick."""
import asyncio
from types import SimpleNamespace

import pytest

from app.intel.geo import lookup, summary
from tests.test_events_and_detection import _FakeDb
from tests.test_weblogs import SQLI_DOC, learned_matcher, make_hub


def _catalog(monkeypatch, *concepts):
    cat = SimpleNamespace(concepts=list(concepts), by_key={c.key: c for c in concepts})
    monkeypatch.setattr("app.threats.catalog.current", lambda: cat)


RCE = SimpleNamespace(key="RCE_UNSAFE_SHELL", label="Remote Code Execution via Unsafe Shell", mitre="T1059.001",
                      category="EXECUTION", severity="CRITICAL", event_type="WEB_EXPLOIT", kind="ATTACK")
SQLI = SimpleNamespace(key="SQL_INJECTION", label="SQL injection", mitre="T1190",
                       category="INITIAL_ACCESS", severity="CRITICAL", event_type="SQL_INJECTION", kind="ATTACK")


def _event(event_type, threat_key=None, aggregated=4):
    fired = [{"threat_key": threat_key, "name": "x"}] if threat_key else []
    return SimpleNamespace(id="e1", event_type=event_type, protocol="HTTPS", severity="CRITICAL",
                           source_ip="203.0.113.34", destination_ip="10.0.3.50", port=443,
                           payload_json={"aggregated_records": aggregated, "learned_detections": fired})


@pytest.mark.asyncio
async def test_a_learned_rce_is_reported_as_rce_not_as_sql_injection(monkeypatch):
    """RCE web telemetry is a WEB_EXPLOIT, which the built-in SQL injection rule also claims; the learned
    threat that fired must name the incident."""
    from app.detection.engine import DetectionEngine

    _catalog(monkeypatch, RCE, SQLI)
    ev = _event("WEB_EXPLOIT", "RCE_UNSAFE_SHELL")
    inc = await DetectionEngine.process_event(_FakeDb([ev]), ev)
    assert inc.title == "Remote Code Execution via Unsafe Shell from 203.0.113.34"
    assert inc.mitre_technique == "T1059.001" and inc.attack_category == "EXECUTION"
    # without a learned detection the built-in rule still applies
    plain = _event("WEB_EXPLOIT")
    assert "SQL Injection" in DetectionEngine._find_matching_rule(plain).name


def test_a_learned_threat_keeps_the_builtin_threshold_of_its_technique(monkeypatch):
    from app.detection.engine import DetectionEngine

    _catalog(monkeypatch, SQLI)
    rule = DetectionEngine._find_matching_rule(_event("SQL_INJECTION", "SQL_INJECTION", 1))
    assert rule.name == "SQL injection" and rule.threshold_count == 1  # built-in SQLi fires on one line


def test_lab_addresses_get_a_stable_simulated_location_and_others_are_never_guessed():
    a, b = lookup("203.0.113.34"), lookup("203.0.113.34")
    assert a == b and a["simulated"] and a["scope"] == "lab"
    assert a["country"] and a["city"] and a["asn"].startswith("AS") and a["network"] == "203.0.113.0/24"
    assert a["reputation"]["verdict"] in ("suspicious", "malicious") and "RFC 5737" in a["note"]
    assert lookup("10.0.3.50")["scope"] == "internal"
    pub = lookup("8.8.8.8")
    assert pub["scope"] == "public" and pub["country"] is None and not pub["simulated"]
    assert lookup("nope")["valid"] is False
    assert summary("198.51.100.152")["country_code"]


@pytest.mark.asyncio
async def test_live_attack_mode_launches_random_learned_attacks_and_stops_cleanly(monkeypatch):
    import app.weblogs.hub as hubmod

    monkeypatch.setattr(hubmod, "CAMPAIGN_FIRST_DELAY", 0.01)
    hub = make_hub(7, matcher=learned_matcher(SQLI_DOC))
    await hub.refresh(force=True)
    messages = hub.subscribe()
    status = await hub.start_campaign(min_gap=3, max_gap=3)
    assert status["running"] and status["attacks"] >= 1 and hub.running  # background traffic started too
    for _ in range(100):
        if hub.campaign_launched:
            break
        await asyncio.sleep(0.05)
    assert hub.campaign_launched == 1
    last = hub.campaign_status()["last"]
    assert last["key"] == "SQL_INJECTION" and 15 <= last["records"] <= 40 and last["source_ips"]
    seen = []
    while not messages.empty():
        seen.append(messages.get_nowait()["type"])
    assert "campaign" in seen
    stopped = await hub.stop_campaign()
    assert not stopped["running"] and not hub.running  # the traffic it started is stopped again
    await hub.shutdown()


@pytest.mark.asyncio
async def test_live_attack_mode_needs_a_learned_attack():
    hub = make_hub(3)  # nothing learned
    with pytest.raises(ValueError, match="No learned attack"):
        await hub.start_campaign()


@pytest.mark.asyncio
async def test_a_new_incident_queues_one_email_sweep_per_burst(monkeypatch):
    from app.notifications import service

    class _Redis:
        keys = set()

        async def set(self, key, *_a, nx=False, ex=None):
            if nx and key in self.keys:
                return False
            self.keys.add(key)
            return True

        async def aclose(self):
            pass

    queued = []
    monkeypatch.setattr("redis.asyncio.from_url", lambda *a, **k: _Redis())
    monkeypatch.setattr("app.workers.tasks.dispatch_email_alerts_task.apply_async", lambda **kw: queued.append(kw))
    assert await service.kick_email_dispatch() is True
    assert await service.kick_email_dispatch() is False  # same burst: already queued
    assert queued == [{"countdown": service.KICK_DELAY_SECONDS, "retry": False}]
