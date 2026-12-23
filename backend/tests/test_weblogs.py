import asyncio
import ipaddress

import pytest

from app.weblogs.generator import LEVEL_RANK, WebTrafficGenerator
from app.learning.extractor import extract_patterns
from app.learning.matcher import PatternMatcher
from app.learning.validation import validate_all
from app.weblogs.hub import WebLogHub, is_attack
from tests.emulation_support import SEED_EMULATIONS, LocalPool, seed_records, seed_registry


def make_hub(seed, matcher=None, escalator=None):
    """A hub whose scenarios are the seed emulations (approved), run in the local sandbox."""
    return WebLogHub(generator=WebTrafficGenerator(seed=seed), escalator=escalator,
                     matcher=matcher if matcher is not None else PatternMatcher(),
                     registry=seed_registry(), pool=LocalPool(seed=seed))


WEB_KEYS = [k for k, s in SEED_EMULATIONS if s == "WEB"]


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


@pytest.mark.parametrize("key", WEB_KEYS)
def test_every_seed_web_emulation_produces_classified_lab_records(key):
    records = seed_records(key, count=60, seed=1)
    attacks = [r for r in records if r["threat"]]
    assert attacks and all(r["threat"]["scenario"] == key for r in attacks)
    assert all(LEVEL_RANK[r["level"]] >= LEVEL_RANK["WARN"] for r in attacks)
    assert all(_safe_ip(r["client_ip"]) for r in records)
    assert all(r["host"].endswith(".lab") for r in records)
    assert all(is_attack(r) for r in attacks) == (key != "UPSTREAM_OUTAGE")


def test_credential_stuffing_escalates_from_401_to_429_and_flags_success():
    records = seed_records("CREDENTIAL_STUFFING", count=800, seed=3)
    statuses = {r["status"] for r in records}
    assert {401, 429} <= statuses
    successes = [r for r in records if r["status"] == 200]
    assert successes and all(r["level"] == "CRITICAL" for r in successes)


def test_attackers_are_stable_per_threat_and_distinct_between_threats():
    sources = {k: {r["client_ip"] for r in seed_records(k, count=60, seed=s) if r["threat"]}
               for k in ("SQL_INJECTION", "XSS", "WEB_SCANNER") for s in (1,)}
    assert sources["SQL_INJECTION"] == {r["client_ip"] for r in seed_records("SQL_INJECTION", count=60, seed=2)
                                        if r["threat"]}
    assert not sources["SQL_INJECTION"] & sources["XSS"] and not sources["XSS"] & sources["WEB_SCANNER"]


def test_tick_scales_with_rate():
    gen = WebTrafficGenerator(seed=5)
    quiet = sum(len(gen.tick(1.0, 5)) for _ in range(50)) / 50
    assert 4 <= quiet <= 6
    assert not any(r["threat"] for r in gen.tick(1.0, 20))  # the generator only makes normal traffic


@pytest.mark.asyncio
async def test_hub_buffers_fans_out_stats_and_throttles_escalation():
    escalated = []

    async def escalator(record, detections):
        assert detections and detections[0].event_type == "SQL_INJECTION"
        escalated.append(record)
        return f"evt-{len(escalated)}"

    hub = make_hub(11, learned_matcher(SQLI_DOC), escalator)
    queue = hub.subscribe()
    await hub.burst("SQL_INJECTION", 25)  # one probing client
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
    # the one event stands for every flagged line of the burst, so correlation sees all 25
    assert escalated[0]["aggregated_records"] == 25

    stats = hub.stats()
    assert stats["requests"] == 55
    assert stats["threats"] == {"SQL_INJECTION": 25}
    assert sum(stats["status_classes"].values()) == 55
    assert len(stats["series"]) == stats["window_seconds"]
    assert any(c["flagged"] for c in stats["top_clients"])
    assert hub.recent(limit=500, min_level="CRITICAL") == [r for r in hub.buffer if r["level"] == "CRITICAL"]

    assert stats["escalated_events"] == 1
    cov = stats["detection"]
    assert cov["recall"] == 1.0 and cov["precision"] == 1.0 and cov["false_alarms"] == 0
    assert cov["by_scenario"]["SQL_INJECTION"]["requests_to_detect"] == 1

    # An upstream outage does not flag the affected customers.
    outage = make_hub(4)
    await outage.burst("UPSTREAM_OUTAGE", 30)
    assert not any(c["flagged"] for c in outage.stats()["top_clients"])

    hub.clear()
    assert not hub.buffer and (await queue.get())["type"] == "batch"
    hub.unsubscribe(queue)


@pytest.mark.asyncio
async def test_hub_control_loop_generates_and_validates():
    hub = make_hub(2, learned_matcher(SCANNER_DOC))
    with pytest.raises(ValueError):
        hub.configure(scenarios={"NOPE": 1})
    status = hub.configure(running=True, rate_per_second=40, scenarios={"WEB_SCANNER": 0.5})
    assert status["running"] and status["scenarios"] == {"WEB_SCANNER": 0.5}
    await hub.pool.fill(hub.emulations()["WEB_SCANNER"])  # warm the pool (the loop refills in the background)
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
    from app.threats.catalog import current
    for concept in current().concepts:
        if concept.severity in ("HIGH", "CRITICAL"):
            assert DetectionEngine._find_matching_rule(ev(concept.event_type, "HTTPS", concept.severity))


@pytest.mark.asyncio
async def test_coverage_says_whether_a_missed_attack_was_ever_learned():
    hub = make_hub(3, learned_matcher(SQLI_DOC))
    await hub.burst("SQL_INJECTION", 5)
    rows = hub.stats()["detection"]["by_scenario"]
    assert rows["SQL_INJECTION"]["learned"] is True
    assert hub.is_learned("BOT_SCRAPING") is False

    scraping = ("Scraping bots", "Automated scraping bots and crawlers harvest product catalogues. "
                "Alert when one source sends more than 40 requests within 10 seconds.")
    bot = make_hub(3, learned_matcher(scraping))
    await bot.burst("BOT_SCRAPING", 60)  # one burst = same instant, so the rate threshold trips
    row = bot.stats()["detection"]["by_scenario"]["BOT_SCRAPING"]
    assert row["learned"] is True and row["detected_sources"] == 1 and row["requests_to_detect"] == 40


@pytest.mark.asyncio
async def test_only_learned_attacks_can_be_simulated():
    hub = make_hub(4, learned_matcher(SQLI_DOC))
    with pytest.raises(ValueError, match="No approved emulation"):
        hub.configure(scenarios={"NOPE": 0.5})
    with pytest.raises(ValueError, match="not been learned"):
        hub.configure(scenarios={"XSS": 0.5})
    with pytest.raises(ValueError, match="not been learned"):
        await hub.burst("BOT_SCRAPING", 3)
    # A rejected request changes nothing, even for the learned scenarios sent with it.
    with pytest.raises(ValueError):
        hub.configure(scenarios={"SQL_INJECTION": 0.4, "XSS": 0.5})
    assert hub.scenarios.get("SQL_INJECTION", 0) == 0
    # Switching an unlearned attack off, and operational conditions, are always allowed.
    status = hub.configure(scenarios={"SQL_INJECTION": 0.4, "XSS": 0, "UPSTREAM_OUTAGE": 0.2})
    assert status["scenarios"]["SQL_INJECTION"] == 0.4 and status["scenarios"]["UPSTREAM_OUTAGE"] == 0.2
    await hub.burst("UPSTREAM_OUTAGE", 2)

    # Knowledge deleted: the attack is switched off, the outage keeps running.
    hub.matcher.load([], "empty")
    hub._prune_unlearned()
    assert hub.scenarios["SQL_INJECTION"] == 0 and hub.scenarios["UPSTREAM_OUTAGE"] == 0.2

    # Emulation retired (no approved version any more): the scenario is switched off too.
    hub.registry.load([e for e in hub.registry.surface("WEB").values() if e.key != "UPSTREAM_OUTAGE"])
    hub._prune_unlearned()
    assert hub.scenarios["UPSTREAM_OUTAGE"] == 0
    with pytest.raises(ValueError, match="No approved emulation"):
        await hub.burst("UPSTREAM_OUTAGE", 1)


@pytest.mark.asyncio
async def test_records_held_back_by_the_cooldown_are_carried_into_the_next_event():
    escalated = []

    async def escalator(record, detections):
        escalated.append(record["aggregated_records"])
        return f"evt-{len(escalated)}"

    hub = make_hub(12, learned_matcher(SQLI_DOC), escalator)
    await hub.burst("SQL_INJECTION", 20)
    await hub.burst("SQL_INJECTION", 20)  # inside the cooldown: held back, not lost
    assert escalated == [20]
    hub._last_escalation = {k: v - 60 for k, v in hub._last_escalation.items()}
    await hub.burst("SQL_INJECTION", 20)
    assert escalated == [20, 40]
