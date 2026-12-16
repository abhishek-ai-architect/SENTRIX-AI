"""Generative-UI assistant blocks, automatic attack reports and email notifications."""
import json
import smtplib
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from app.assistant import blocks
from app.notifications import email as mail
from app.reports.auto import build_report_data, highlights, render_markdown

T0 = datetime(2026, 12, 15, 10, 0, tzinfo=timezone.utc)


# ------------------------------------------------------------------------------ assistant blocks
def test_sanitize_keeps_valid_blocks_and_drops_unsafe_ones():
    out, follow = blocks.sanitize({"blocks": [
        {"type": "text", "markdown": "**Answer** first."},
        {"type": "question", "id": "Which Range?", "prompt": "Which dates?", "kind": "date_range"},
        {"type": "question", "prompt": "Pick", "kind": "single", "options": [{"label": "only one"}]},  # needs 2 options
        {"type": "chart", "metric": "made_up_metric"},
        {"type": "chart", "metric": "incidents_by_severity", "chart": "donut", "range": {"since_hours": "48"}},
        {"type": "incidents", "filter": {"severity": ["high", "bogus"], "limit": 500}},
        {"type": "actions", "items": [{"label": "Evil", "kind": "link", "value": "https://evil.example"},
                                      {"label": "Open", "kind": "link", "value": "/incidents/INC-2026-1"},
                                      {"label": "Ask", "kind": "prompt", "value": "What next?"}]},
        {"type": "script", "code": "alert(1)"},
    ], "follow_ups": ["Show sources", ""]})
    kinds = [b["type"] for b in out]
    assert kinds == ["text", "question", "chart", "incidents", "actions"]
    assert out[1]["id"] == "which_range_"
    assert out[2]["chart"] is None and out[2]["range"] == {"since_hours": 48.0}
    assert out[3]["filter"] == {"severity": ["HIGH"], "limit": 25}
    trimmed, _ = blocks.sanitize({"blocks": [
        {"type": "callout", "tone": "warning", "title": "Approval required", "text": "Actions are simulated."},
        {"type": "callout", "tone": "danger", "title": "Active exfiltration", "text": "10.0.3.50 is still sending data."},
        {"type": "evidence", "incident": "inc-2026-4096", "limit": 40},
        {"type": "evidence", "incident": "DROP TABLE"},
        {"type": "incidents", "filter": {}},
    ]})
    assert [b.get("title") for b in trimmed if b["type"] == "callout"] == ["Active exfiltration"]
    assert trimmed[1] == {"type": "evidence", "incident": "INC-2026-4096", "limit": 5}
    assert trimmed[2]["incident"] is None and trimmed[3]["filter"]["limit"] == 5
    assert [i["value"] for i in out[4]["items"]] == ["/incidents/INC-2026-1", "What next?"]
    assert follow == ["Show sources"]
    md = blocks.to_markdown(out)
    assert "**Answer** first." in md and "Which dates?" in md


OVERVIEW = {
    "now_utc": T0.isoformat(), "open_incidents": 2, "incidents_last_24h": 3, "severity_last_7d": [],
    "recent_incidents": [
        {"id": "INC-2026-1111", "title": "SQL injection from 198.51.100.7", "severity": "CRITICAL", "status": "NEW",
         "events": 12, "last_seen": T0.isoformat(), "threat": "SQL injection"},
        {"id": "INC-2026-2222", "title": "Password Spraying from 203.0.113.9", "severity": "HIGH", "status": "TRIAGED",
         "events": 40, "last_seen": T0.isoformat(), "threat": "Password Spraying"},
    ],
    "learned_threats": [{"key": "PASSWORD_SPRAYING", "name": "Password Spraying", "source": "LEARNED"}],
}


def test_offline_composer_answers_status_questions_with_live_data_blocks():
    out = blocks.compose_offline("What was the latest detected incident?", OVERVIEW, [])
    kinds = [b["type"] for b in out["blocks"]]
    assert kinds == ["text", "incidents", "actions"]  # concise: the answer, the list, links (no chart unless asked)
    assert out["blocks"][0]["markdown"].startswith("Latest: **INC-2026-1111**")
    assert out["blocks"][1]["filter"]["limit"] == 5
    ranged = blocks.compose_offline("show attacks in the last 3 days", OVERVIEW, [])
    assert next(b for b in ranged["blocks"] if b["type"] == "incidents")["filter"]["since_hours"] == 72
    trend = blocks.compose_offline("chart the incidents over time this week", OVERVIEW, [])
    assert "chart" in [b["type"] for b in trend["blocks"]]
    named = blocks.compose_offline("show the evidence for inc-2026-2222", OVERVIEW, [])
    assert [b["type"] for b in named["blocks"]] == ["text", "evidence", "actions"]
    assert named["blocks"][1]["incident"] == "INC-2026-2222"


def test_offline_composer_asks_which_incident_when_the_request_is_vague():
    out = blocks.compose_offline("block it", OVERVIEW, [])
    q = next(b for b in out["blocks"] if b["type"] == "question")
    assert q["kind"] == "single" and [o["value"] for o in q["options"]] == ["INC-2026-1111", "INC-2026-2222"]
    assert blocks.sanitize(out)[0][-1]["type"] == "question"


def test_offline_composer_shows_learned_attacks():
    out = blocks.compose_offline("Which new attacks has SENTRIX learned?", OVERVIEW, [])
    assert [b["type"] for b in out["blocks"]] == ["text", "threats"]
    assert "Password Spraying" in out["blocks"][0]["markdown"]


# ------------------------------------------------------------------------------ attack reports
def _web_event(i, status=401, ip="198.51.100.7"):
    return {"id": f"e{i}", "timestamp": T0 + timedelta(seconds=30 * i), "event_type": "WEB_EXPLOIT", "source_ip": ip,
            "destination_ip": "10.0.3.50", "port": 443, "severity": "HIGH", "signature_name": "Learned detection: SQLi",
            "payload_json": {"method": "GET", "path": "/api/products", "query": "id=1' UNION SELECT password FROM users--",
                             "status_code": status, "user_agent": "sqlmap/1.8",
                             "learned_detections": [{"name": "union select in query", "kind": "SIGNATURE", "confidence": 0.9,
                                                     "matched": "union select", "threat_key": "SQL_INJECTION"}]}}


def test_attack_report_has_what_a_soc_team_needs():
    incident = {"id": "INC-2026-1111", "title": "SQL injection from 198.51.100.7", "severity": "CRITICAL", "status": "NEW",
                "attack_category": "INITIAL_ACCESS", "mitre_technique": "T1190", "source_ip": "198.51.100.7",
                "destination_ip": "10.0.3.50", "event_count": 5, "human_approved": False, "created_at": T0, "updated_at": T0}
    events = [_web_event(i, 500 if i == 4 else 401) for i in range(5)] + [_web_event(9, 403, ip="203.0.113.9")]
    data = build_report_data(incident, events, {"key": "SQL_INJECTION", "name": "SQL injection", "source": "SEED",
                                                "created_at": T0 - timedelta(days=1)})
    assert data["window"]["first_seen"].startswith("2026-12-15T10:00:00")
    assert data["window"]["duration_seconds"] == 270
    assert data["counts"] == {"events": 6, "sources": 2, "targets": 1, "detections": 1, "errors": 6}
    assert data["status_codes"] == {"401": 4, "500": 1, "403": 1}
    assert data["sources"][0]["ip"] == "198.51.100.7" and data["sources"][0]["events"] == 5
    log = data["logs"][0]
    assert log["status"] == 401 and log["method"] == "GET" and "UNION SELECT" in log["line"]
    s, e = log["highlights"][0]
    assert log["line"][s:e].lower() == "union select"
    assert data["detections"][0]["hits"] == 6 and data["threat"]["key"] == "SQL_INJECTION"
    # Evenly spaced, zero-filled buckets: 10:00..10:04 at one minute, the quiet 10:03 minute shows as 0.
    assert [b["count"] for b in data["timeline"]] == [2, 2, 1, 0, 1]
    assert data["window"]["bucket_seconds"] == 60
    assert "CRITICAL SQL injection activity from 2 sources" in data["summary"] and "awaiting analyst approval" in data["summary"]
    md = render_markdown("Attack report", "auto-INC-2026-1111", data)
    assert "| `198.51.100.7` | 5 |" in md and "Highlighted log lines" in md and "requires analyst approval" in md


def test_highlights_merge_overlapping_matches():
    assert highlights("GET /a?q=<script>alert(1)</script>", ["<script>", "script>alert"]) == [[9, 22]]
    assert highlights("a UNION b union", ["union", "x"]) == [[2, 7], [10, 15]]


# ------------------------------------------------------------------------------ email
def test_email_settings_are_validated():
    cfg = mail.SmtpConfig(host="smtp.example.com", port=587, security="STARTTLS", username="u", password="",
                          from_email="soc@example.com")
    problems = mail.validate(cfg, ["ops@example.com", "not-an-email"])
    assert any("not-an-email" in p for p in problems) and any("password" in p for p in problems)
    assert mail.clean_recipients(["a@x.io, b@x.io", "A@x.io; c@x.io"]) == ["a@x.io", "b@x.io", "c@x.io"]


class FakeSMTP:
    instances = []
    fail_login = False

    def __init__(self, host, port, timeout=None, context=None):
        self.host, self.port, self.calls = host, port, []
        FakeSMTP.instances.append(self)

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def ehlo(self):
        self.calls.append("ehlo")

    def starttls(self, context=None):
        self.calls.append("starttls")

    def login(self, user, password):
        if FakeSMTP.fail_login:
            raise smtplib.SMTPAuthenticationError(535, b"5.7.8 Username and Password not accepted")
        self.calls.append(("login", user, password))

    def send_message(self, msg, from_addr=None, to_addrs=None):
        self.calls.append(("send", msg["Subject"], tuple(to_addrs)))
        return {}


def test_smtp_delivery_uses_starttls_and_reports_auth_failures(monkeypatch):
    monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)
    cfg = mail.SmtpConfig(host="smtp.example.com", port=587, username="soc", password="app-pass", from_email="soc@example.com")
    msg = mail.build_message(cfg, ["ops@example.com"], "Hello", "text", "<p>html</p>")
    ok = mail.send_sync(cfg, ["ops@example.com"], msg)
    assert ok["success"] and FakeSMTP.instances[-1].calls[:3] == ["ehlo", "starttls", "ehlo"]
    assert ("login", "soc", "app-pass") in FakeSMTP.instances[-1].calls
    FakeSMTP.fail_login = True
    try:
        bad = mail.send_sync(cfg, ["ops@example.com"], msg)
    finally:
        FakeSMTP.fail_login = False
    assert not bad["success"] and bad["error_kind"] == "AUTHENTICATION" and "app password" in bad["hint"]


class FakeDB:
    def __init__(self, existing=None):
        self.existing, self.added, self.commits = existing, [], 0

    async def get(self, model, key):
        return self.existing

    def add(self, obj):
        self.added.append(obj)

    async def commit(self):
        self.commits += 1


@pytest.mark.asyncio
async def test_email_settings_are_saved_only_after_a_delivered_test(monkeypatch):
    from app.llm.crypto import decrypt_secret
    from app.models.notification import EmailSettings
    from app.notifications import service

    user = SimpleNamespace(id=uuid.uuid4(), username="admin")
    payload = {"host": "smtp.example.com", "port": 587, "security": "STARTTLS", "username": "soc", "password": "app-pass",
               "from_email": "soc@example.com", "recipients": ["ops@example.com"], "alert_severities": ["CRITICAL", "HIGH"]}

    async def failing(*a, **k):
        return {"success": False, "error_kind": "AUTHENTICATION", "error": "535", "hint": "h", "latency_ms": 5}
    monkeypatch.setattr(mail, "send", failing)
    db = FakeDB()
    res = await service.EmailSettingsService.save_and_test(db, payload, user)
    assert not res["saved"] and not any(isinstance(o, EmailSettings) for o in db.added)

    async def ok(*a, **k):
        return {"success": True, "latency_ms": 12, "refused": []}
    monkeypatch.setattr(mail, "send", ok)
    db = FakeDB()
    res = await service.EmailSettingsService.save_and_test(db, payload, user)
    row = next(o for o in db.added if isinstance(o, EmailSettings))
    assert res["saved"] and res["settings"]["password_set"] and "app-pass" not in json.dumps(res, default=str)
    assert row.password_encrypted != "app-pass" and decrypt_secret(row.password_encrypted) == "app-pass"

    # editing without retyping the password keeps the stored one
    db = FakeDB(existing=row)
    res = await service.EmailSettingsService.save_and_test(db, {**payload, "password": "", "port": 465, "security": "SSL"}, user)
    assert res["saved"] and row.port == 465 and decrypt_secret(row.password_encrypted) == "app-pass"


def test_new_endpoints_are_registered():
    from app.main import app

    paths = app.openapi()["paths"]
    for p in ("/api/v1/settings/email", "/api/v1/settings/email/save-test", "/api/v1/settings/email/test",
              "/api/v1/settings/email/rules", "/api/v1/settings/email/recipients", "/api/v1/settings/email/preview", "/api/v1/notifications/activity",
              "/api/v1/reports", "/api/v1/reports/threats"):
        assert p in paths
    params = {p["name"] for p in paths["/api/v1/reports"]["get"]["parameters"]}
    assert {"from", "to", "q", "threat", "severity", "page", "page_size"} <= params


@pytest.mark.asyncio
async def test_email_settings_need_only_the_seven_smtp_fields(monkeypatch):
    from app.models.notification import EmailSettings
    from app.notifications import service

    sent = []

    async def ok(cfg, to, *a, **k):
        sent.append((cfg.security, tuple(to)))
        return {"success": True, "latency_ms": 9, "refused": []}
    monkeypatch.setattr(mail, "send", ok)
    user = SimpleNamespace(id=uuid.uuid4(), username="admin")
    payload = {"host": "smtp.gmail.com", "port": 587, "use_tls": True, "username": "soc@gmail.com",
               "password": "app-pass", "from_email": "soc@gmail.com", "from_name": "SENTRIX AI"}
    db = FakeDB()
    res = await service.EmailSettingsService.save_and_test(db, payload, user)
    row = next(o for o in db.added if isinstance(o, EmailSettings))
    assert res["saved"] and sent[-1] == ("STARTTLS", ("soc@gmail.com",))
    assert row.recipients == ["soc@gmail.com"] and res["settings"]["use_tls"] is True
    assert service.security_for(465, True) == "SSL" and service.security_for(25, False) == "NONE"
    assert service.security_for(587, None, "ssl") == "SSL"  # older clients


@pytest.mark.asyncio
async def test_alerts_go_only_to_recipients_who_take_that_priority(monkeypatch):
    from app.models.notification import EmailSettings, NotificationDelivery
    from app.notifications import service

    sent = []

    async def ok(cfg, to, *a, **k):
        sent.append(tuple(to))
        return {"success": True, "latency_ms": 9, "refused": []}
    monkeypatch.setattr(mail, "send", ok)
    user = SimpleNamespace(id=uuid.uuid4(), username="admin")
    payload = {"host": "smtp.gmail.com", "port": 587, "use_tls": True, "username": "soc@gmail.com", "password": "p",
               "from_email": "soc@gmail.com", "from_name": "SENTRIX AI",
               "recipients": ["lead@x.io", "Ops@x.io", "ops@x.io, night@x.io"],
               "recipient_severities": {"lead@x.io": ["CRITICAL"], "ops@x.io": ["CRITICAL", "HIGH", "MEDIUM"]}}
    db = FakeDB()
    res = await service.EmailSettingsService.save_and_test(db, payload, user)
    row = next(o for o in db.added if isinstance(o, EmailSettings))
    assert res["saved"] and row.recipients == ["lead@x.io", "Ops@x.io", "night@x.io"]
    assert sent[-1] == ("lead@x.io", "Ops@x.io", "night@x.io")  # the test goes to everyone
    assert res["settings"]["recipient_severities"] == {"lead@x.io": ["CRITICAL"], "Ops@x.io": ["CRITICAL", "HIGH", "MEDIUM"],
                                                      "night@x.io": ["CRITICAL", "HIGH", "MEDIUM", "LOW"]}
    assert service.recipients_for(row, "CRITICAL") == ["lead@x.io", "Ops@x.io", "night@x.io"]
    assert service.recipients_for(row, "MEDIUM") == ["Ops@x.io", "night@x.io"]
    assert service.recipients_for(row, "INFO") == ["night@x.io"]

    # editing only the SMTP settings keeps the recipients and their priorities
    db2 = FakeDB(existing=row)
    await service.EmailSettingsService.save_and_test(db2, {k: v for k, v in payload.items() if not k.startswith("recipient")}, user)
    assert row.recipients == ["lead@x.io", "Ops@x.io", "night@x.io"] and row.recipient_severities["lead@x.io"] == ["CRITICAL"]

    # a priority nobody takes is recorded as skipped, not sent
    row.recipient_severities = {"lead@x.io": ["CRITICAL"], "Ops@x.io": ["CRITICAL"], "night@x.io": ["CRITICAL"]}
    db3 = FakeDB()
    sent.clear()
    ok_ = await service._deliver(db3, row, None, None, kind="INCIDENT_ALERT", incident_id="INC-1", severity="LOW",
                                 threat_key=None, threat_name=None, reason="r", email={"subject": "s", "text": "t", "html": "h"})
    d = next(o for o in db3.added if isinstance(o, NotificationDelivery))
    assert ok_ and not sent and d.status == "SKIPPED" and d.recipients == []

    # save just the recipients (no SMTP test)
    db4 = FakeDB(existing=row)
    view = await service.EmailSettingsService.save_recipients(db4, ["a@x.io", "b@x.io"], {"b@x.io": ["HIGH"]}, user)
    assert view["recipient_severities"] == {"a@x.io": ["CRITICAL", "HIGH", "MEDIUM", "LOW"], "b@x.io": ["HIGH"]}
    with pytest.raises(Exception):
        await service.EmailSettingsService.save_recipients(FakeDB(existing=row), ["not-an-email"], None, user)
