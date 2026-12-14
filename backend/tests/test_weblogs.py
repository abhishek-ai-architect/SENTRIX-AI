import asyncio
import ipaddress

import pytest

from app.weblogs.generator import LEVEL_RANK, SCENARIOS, WebTrafficGenerator
from app.learning.extractor import extract_patterns
from app.learning.matcher import PatternMatcher
from app.learning.validation import validate_all
from app.weblogs.hub import SECURITY_SCENARIOS, WebLogHub


def learned_matcher(*texts):
    """A matcher loaded with what SENTRIX learns from the given (title, text) documents."""
    rows = []
    for i, (title, text) in enumerate(texts):
        accepted, _ = validate_all(extract_patterns(title, text))
        for j, d in enumerate(accepted):
            rows.append({**d.__dict__, "id": f"p{i}-{j}", "status": "ACTIVE",
                         "true_positives": 0, "false_positives": 0})
    m = PatternMatcher()
    m.load(rows)
    return m


SCANNER_DOC = ("Web scanning", "Vulnerability scanners like Nikto and gobuster do forced browsing (T1595).")

SQLI_DOC = ("SQL injection", "Attackers use SQL injection (UNION SELECT, OR 1=1, SLEEP) against web APIs. "
            "Tools such as sqlmap automate SQL injection.")

DOC_NETS = [ipaddress.ip_network(n) for n in ("192.0.2.0/24", "198.51.100.0/24", "203.0.113.0/24", "10.0.0.0/8")]


def _safe_ip(ip: str) -> bool:
    addr = ipaddress.ip_address(ip)
    return any(addr in net for net in DOC_NETS)


def test_baseline_is_mostly_healthy_and_uses_reserved_addresses():
    gen = WebTrafficGenerator(seed=7)
    records = [gen.baseline() for _ in range(2000)]
    ok = sum(1 for r in records if r["status"] < 400)
    assert ok / len(records) > 0.9
    assert all(_safe_ip(r["client_ip"]) for r in records)
    assert all(r["host"].endswith(".lab") for r in records)
    assert not any(r["threat"] for r in records)
    # levels follow status codes
    for r in records:
        if r["status"] >= 500:
            assert r["level"] == "ERROR"
        elif r["status"] in (401, 403, 429):
            assert r["level"] == "WARN"


@pytest.mark.parametrize("key", list(SCENARIOS))
def test_every_scenario_produces_classified_records(key):
    gen = WebTrafficGenerator(seed=1)
    records = [gen.scenario(key) for _ in range(60)]
    assert all(r["threat"]["scenario"] == key for r in records)
    assert all(LEVEL_RANK[r["level"]] >= LEVEL_RANK["WARN"] for r in records)
    assert all(_safe_ip(r["client_ip"]) for r in records)
    assert (key in SECURITY_SCENARIOS) == (key != "ERROR_STORM")


def test_credential_stuffing_escalates_from_401_to_429_and_flags_success():
    gen = WebTrafficGenerator(seed=3)
    records = [gen.scenario("CREDENTIAL_STUFFING") for _ in range(800)]
    statuses = {r["status"] for r in records}
    assert {401, 429} <= statuses
    successes = [r for r in records if r["status"] == 200]
    assert successes and all(r["level"] == "CRITICAL" for r in successes)


def test_tick_scales_with_rate_and_intensity():
    gen = WebTrafficGenerator(seed=5)
    quiet = sum(len(gen.tick(1.0, 5, {})) for _ in range(50)) / 50
    busy = sum(len(gen.tick(1.0, 5, {"SQLI_PROBE": 1.0})) for _ in range(50)) / 50
    assert 4 <= quiet <= 6
    assert busy - quiet == pytest.approx(SCENARIOS["SQLI_PROBE"].max_rate, abs=1.0)
    assert gen.tick(1.0, 5, {"UNKNOWN": 1.0})  # unknown keys are ignored by the generator


@pytest.mark.asyncio
async def test_hub_buffers_fans_out_stats_and_throttles_escalation():
    escalated = []

    async def escalator(record, detections):
        assert detections and detections[0].event_type == "SQL_INJECTION"
        escalated.append(record)
        return f"evt-{len(escalated)}"

    hub = WebLogHub(generator=WebTrafficGenerator(seed=11), escalator=escalator, matcher=learned_matcher(SQLI_DOC))
    queue = hub.subscribe()
    await hub.burst("SQLI_PROBE", 25)  # one probing client
    await hub.ingest([hub.generator.baseline() for _ in range(30)])

    first = await asyncio.wait_for(queue.get(), 1)
    assert first["type"] == "batch" and len(first["records"]) == 25
    assert len(hub.buffer) == 55
    # Learned SQL-injection signatures flag every probe and none of the shoppers; one event per
    # (event type, client) per cooldown window, linked from the record.
    assert all(r.get("detections") for r in hub.buffer if r.get("threat"))
    assert not any(r.get("detections") for r in hub.buffer if not r.get("threat"))
    assert len(escalated) == 1
    assert sum(1 for r in hub.buffer if r.get("event_id")) == 1

    stats = hub.stats()
    assert stats["requests"] == 55
    assert stats["threats"] == {"SQLI_PROBE": 25}
    assert sum(stats["status_classes"].values()) == 55
    assert len(stats["series"]) == stats["window_seconds"]
    assert any(c["flagged"] for c in stats["top_clients"])
    assert hub.recent(limit=500, min_level="CRITICAL") == [r for r in hub.buffer if r["level"] == "CRITICAL"]

    assert stats["escalated_events"] == 1
    cov = stats["detection"]
    assert cov["recall"] == 1.0 and cov["precision"] == 1.0 and cov["false_alarms"] == 0
    assert cov["by_scenario"]["SQLI_PROBE"]["requests_to_detect"] == 1

    # An upstream outage does not flag the affected customers.
    outage = WebLogHub(generator=WebTrafficGenerator(seed=4))
    await outage.burst("ERROR_STORM", 30)
    assert not any(c["flagged"] for c in outage.stats()["top_clients"])

    hub.clear()
    assert not hub.buffer and (await queue.get())["type"] == "batch"
    hub.unsubscribe(queue)


@pytest.mark.asyncio
async def test_hub_control_loop_generates_and_validates():
    hub = WebLogHub(generator=WebTrafficGenerator(seed=2), matcher=learned_matcher(SCANNER_DOC))
    with pytest.raises(ValueError):
        hub.configure(scenarios={"NOPE": 1})
    status = hub.configure(running=True, rate_per_second=40, scenarios={"WEB_SCANNER": 0.5})
    assert status["running"] and status["scenarios"] == {"WEB_SCANNER": 0.5}
    await asyncio.sleep(0.6)
    await hub.shutdown()
    assert len(hub.buffer) > 5
    assert any(r.get("threat") for r in hub.buffer)
    assert hub.configure(rate_per_second=999)["rate_per_second"] == 60.0


def test_web_events_match_web_detection_rules():
    from types import SimpleNamespace
    from app.detection.engine import DetectionEngine

    def ev(event_type, protocol, severity="HIGH"):
        return SimpleNamespace(event_type=event_type, protocol=protocol, severity=severity)

    assert DetectionEngine._find_matching_rule(ev("AUTH_FAILURE", "HTTPS")).rule_id == "RULE-007"
    assert DetectionEngine._find_matching_rule(ev("RECON", "HTTPS", "MEDIUM")).rule_id == "RULE-008"
    assert DetectionEngine._find_matching_rule(ev("SQL_INJECTION", "HTTPS", "CRITICAL")).rule_id == "RULE-003"
    # Network telemetry keeps its original rules.
    assert DetectionEngine._find_matching_rule(ev("AUTH_FAILURE", "SSH")).rule_id == "RULE-001"
    assert DetectionEngine._find_matching_rule(ev("PORT_SCAN", "TCP", "MEDIUM")).rule_id == "RULE-002"
    # Every event type a learned pattern can raise for HIGH/CRITICAL threats lands on a rule.
    from app.learning.extractor import PLAYBOOK
    for concept in PLAYBOOK:
        if concept.severity in ("HIGH", "CRITICAL"):
            assert DetectionEngine._find_matching_rule(ev(concept.event_type, "HTTPS", concept.severity))


@pytest.mark.asyncio
async def test_coverage_says_whether_a_missed_attack_was_ever_learned():
    hub = WebLogHub(generator=WebTrafficGenerator(seed=3), matcher=learned_matcher(SQLI_DOC))
    await hub.burst("SQLI_PROBE", 5)
    rows = hub.stats()["detection"]["by_scenario"]
    assert rows["SQLI_PROBE"]["learned"] is True
    assert hub.is_learned("BOT_SCRAPING") is False

    scraping = ("Scraping bots", "Automated scraping bots and crawlers harvest product catalogues. "
                "Alert when one source sends more than 40 requests within 10 seconds.")
    bot = WebLogHub(generator=WebTrafficGenerator(seed=3), matcher=learned_matcher(scraping))
    await bot.burst("BOT_SCRAPING", 60)  # one burst = same instant, so the rate threshold trips
    row = bot.stats()["detection"]["by_scenario"]["BOT_SCRAPING"]
    assert row["learned"] is True and row["detected_sources"] == 1 and row["requests_to_detect"] == 40


@pytest.mark.asyncio
async def test_only_learned_attacks_can_be_simulated():
    hub = WebLogHub(generator=WebTrafficGenerator(seed=4), matcher=learned_matcher(SQLI_DOC))
    with pytest.raises(ValueError, match="not been learned"):
        hub.configure(scenarios={"XSS_PROBE": 0.5})
    with pytest.raises(ValueError, match="not been learned"):
        await hub.burst("BOT_SCRAPING", 3)
    # A rejected request changes nothing, even for the learned scenarios sent with it.
    with pytest.raises(ValueError):
        hub.configure(scenarios={"SQLI_PROBE": 0.4, "XSS_PROBE": 0.5})
    assert hub.scenarios.get("SQLI_PROBE", 0) == 0
    # Switching an unlearned attack off, and operational conditions, are always allowed.
    status = hub.configure(scenarios={"SQLI_PROBE": 0.4, "XSS_PROBE": 0, "ERROR_STORM": 0.2})
    assert status["scenarios"]["SQLI_PROBE"] == 0.4 and status["scenarios"]["ERROR_STORM"] == 0.2
    await hub.burst("ERROR_STORM", 2)

    # Knowledge deleted: the attack is switched off, the outage keeps running.
    hub.matcher.load([], "empty")
    hub._prune_unlearned()
    assert hub.scenarios["SQLI_PROBE"] == 0 and hub.scenarios["ERROR_STORM"] == 0.2
