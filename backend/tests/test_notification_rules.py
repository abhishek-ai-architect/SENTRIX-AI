"""Notification rules (when SENTRIX emails) and the alert email templates."""
import re

from app.notifications import rules as policy
from app.notifications import template as tpl

APP = "http://localhost:8080"
LOGO = "https://ik.imagekit.io/hvkumkcym/logo.png"


# ------------------------------------------------------------------------------ rules
def test_defaults_are_tiered_by_severity():
    r = policy.normalize(None)
    assert {s: r["severity"][s]["mode"] for s in policy.SEVERITIES} == {
        "CRITICAL": "IMMEDIATE", "HIGH": "IMMEDIATE", "MEDIUM": "REPEATED", "LOW": "OFF"}
    assert r["severity"]["MEDIUM"]["count"] == 5 and r["critical_always"] is True
    assert policy.emailed_severities(r) == ["CRITICAL", "HIGH", "MEDIUM"]


def test_legacy_severity_choice_is_kept():
    r = policy.default_rules(["CRITICAL"])
    assert r["severity"]["HIGH"]["mode"] == "OFF" and r["severity"]["MEDIUM"]["mode"] == "OFF"
    assert policy.default_rules(["CRITICAL", "LOW"])["severity"]["LOW"]["mode"] == "IMMEDIATE"


def test_normalize_clamps_and_drops_bad_input():
    r = policy.normalize({"severity": {"HIGH": {"mode": "bogus", "count": -4, "window_minutes": 10 ** 9}},
                          "threats": [{"key": "XSS", "mode": "repeated", "count": 1}, {"key": "XSS", "mode": "OFF"},
                                      {"name": "no key"}, "junk"], "cooldown_minutes": 1})
    assert r["severity"]["HIGH"]["mode"] == "IMMEDIATE"  # falls back to the default
    assert r["severity"]["HIGH"]["window_minutes"] == 7 * 24 * 60
    assert len(r["threats"]) == 1 and r["threats"][0]["mode"] == "REPEATED" and r["threats"][0]["count"] == 2
    assert r["cooldown_minutes"] == 5


def test_threat_override_wins_but_never_silences_critical():
    r = policy.normalize({"threats": [{"key": "SQL_INJECTION", "name": "SQL injection", "mode": "OFF"},
                                      {"key": "XSS", "name": "Cross-site scripting", "mode": "REPEATED", "count": 4, "window_minutes": 30}]})
    assert policy.rule_for("HIGH", "SQL_INJECTION", r)["mode"] == "OFF"
    crit = policy.rule_for("CRITICAL", "SQL_INJECTION", r)
    assert crit["mode"] == "IMMEDIATE" and "always" in crit["reason"]
    xss = policy.rule_for("HIGH", "XSS", r)
    assert xss["mode"] == "REPEATED" and xss["reason"] == "Cross-site scripting rule: email after 4 detections within 30 min"
    assert policy.rule_for("MEDIUM", None, r)["reason"] == "MEDIUM incidents: email after 5 detections within 1 hour"
    r["critical_always"] = False
    assert policy.rule_for("CRITICAL", "SQL_INJECTION", r)["mode"] == "OFF"


def test_repeat_rule_fires_at_the_count_then_waits_for_the_cooldown():
    rule = {"mode": "REPEATED", "count": 5, "window_minutes": 60}
    assert not policy.repeat_due(4, rule, None, 30)
    assert policy.repeat_due(5, rule, None, 30)
    assert not policy.repeat_due(50, rule, 45, 30)  # quiet for max(cooldown, window) = 60 min
    assert policy.repeat_due(50, rule, 61, 30)
    assert not policy.repeat_due(50, {**rule, "mode": "IMMEDIATE"}, None, 30)


# ------------------------------------------------------------------------------ templates
INCIDENT = {"id": "INC-2026-1111", "title": "SQL injection from 198.51.100.7", "severity": "CRITICAL", "status": "NEW",
            "attack_category": "INITIAL_ACCESS", "mitre_technique": "T1190", "source_ip": "198.51.100.7",
            "destination_ip": "10.0.3.50", "event_count": 6}
REPORT = {"id": "auto-INC-2026-1111", "threat_name": "SQL injection", "data": {
    "summary": "CRITICAL SQL injection activity from 198.51.100.7: 6 events.",
    "threat": {"key": "SQL_INJECTION", "name": "SQL injection"},
    "window": {"first_seen": "2026-12-15T10:00:00+00:00", "last_seen": "2026-12-15T10:04:30+00:00", "duration_seconds": 270},
    "counts": {"events": 6, "sources": 1, "detections": 1},
    "sources": [{"ip": "198.51.100.7", "events": 6, "first_seen": "2026-12-15T10:00:00+00:00", "last_seen": "2026-12-15T10:04:30+00:00"}],
    "status_codes": {"401": 5, "200": 1},
    "detections": [{"name": "union select in query", "hits": 6, "confidence": 0.9}],
    "logs": [{"time": "2026-12-15T10:00:00+00:00", "source_ip": "198.51.100.7", "status": 401, "path": "/api?id=1'",
              "line": "GET /api?id=1' UNION SELECT <script> 401 \"sqlmap/1.8\"", "highlights": [[15, 27]], "matched": ["union select in query"]}],
    "recommendations": [{"phase": "containment", "description": "Block 198.51.100.7 (simulated)."}],
}}


def test_incident_alert_is_marked_defanged_themed_and_escaped():
    out = tpl.incident_alert(INCIDENT, REPORT, APP, reason="CRITICAL incidents are always emailed immediately", logo_url=LOGO)
    assert out["subject"] == "[TLP:AMBER] [CRITICAL] SQL injection from 198.51.100[.]7 · INC-2026-1111"
    html = out["html"]
    assert LOGO in html and "TLP:AMBER" in html and "@media only screen and (max-width:620px)" in html
    assert tpl.THEMES["CRITICAL"]["accent"] in html and tpl.THEMES["LOW"]["accent"] not in html
    assert "198.51.100[.]7" in html and "198.51.100.7" not in html  # every IOC defanged
    assert "&lt;script&gt;" in html and "<script>" not in html
    assert ">UNION SELECT</span>" in html  # highlighted evidence
    assert "https://attack.mitre.org/techniques/T1190/" in html
    assert f"{APP}/reports/auto-INC-2026-1111" in html and f"{APP}/incidents/INC-2026-1111" in html
    assert "Possible impact" in html  # one request was answered 200
    assert "Why you got this" in html and "always emailed immediately" in out["text"]
    assert "BOTTOM LINE" in out["text"] and "INDICATORS (defanged)" in out["text"]


def test_each_severity_has_its_own_colour():
    accents = set()
    for sev in ("CRITICAL", "HIGH", "MEDIUM", "LOW"):
        html = tpl.incident_alert({**INCIDENT, "severity": sev}, REPORT, APP)["html"]
        accent = tpl.THEMES[sev]["accent"]
        assert html.count(accent) >= 3
        accents.add(accent)
    assert len(accents) == 4


def test_impact_reads_the_status_codes():
    assert tpl.impact({"403": 4})[0] == "Blocked"
    assert tpl.impact({"403": 4, "200": 1})[0] == "Possible impact"
    assert tpl.impact({"500": 2})[0].startswith("Errors")
    assert tpl.impact({})[0] == "Unknown"


def test_defang():
    assert tpl.defang("http://evil.example/x from 203.0.113.9") == "hxxp://evil.example/x from 203.0.113[.]9"


def test_repeat_alert_summarises_the_window():
    rows = [{**INCIDENT, "id": f"INC-2026-{n}", "severity": "MEDIUM", "last_seen": "2026-12-15T10:0%d:00+00:00" % n,
             "event_count": 2, "status_codes": {"403": 2}} for n in range(3)]
    out = tpl.repeat_alert("SQL injection", "MEDIUM", rows, 6, 60, REPORT, APP, reason="MEDIUM incidents: email after 5 detections within 1 hour",
                           window_text="1 hour")
    assert out["subject"] == "[TLP:AMBER] [MEDIUM] Repeated SQL injection: 6 detections in 1 hour"
    assert all(f"INC-2026-{n}" in out["html"] for n in range(3)) and tpl.THEMES["MEDIUM"]["accent"] in out["html"]
    assert "Blocked" in out["html"]


def test_test_email_lists_the_rules():
    out = tpl.test_email(APP, "admin", ["CRITICAL incidents: email immediately"], logo_url=LOGO)
    assert "CRITICAL incidents: email immediately" in out["html"] and LOGO in out["html"]
    assert not re.search(r"<script", out["html"])


def test_readable_names_and_internal_targets_stay_readable():
    raw = {**REPORT, "threat_name": "INITIAL_ACCESS", "data": {**REPORT["data"], "threat": {"name": "INITIAL_ACCESS"},
                                                               "summary": "CRITICAL INITIAL_ACCESS activity from 198.51.100.7 against 10.0.3.50:443."}}
    out = tpl.incident_alert(INCIDENT, raw, APP)
    assert "Initial Access detected" in out["html"] and "INITIAL_ACCESS" not in out["subject"]
    assert "from 198.51.100[.]7 against 10.0.3.50:443" in out["html"]
    assert "6 hits" in out["html"] and tpl._plural(1, "hit") == "1 hit"
