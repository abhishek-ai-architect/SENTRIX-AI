"""Email notification settings (save only after a delivered test) and incident alert delivery."""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.exceptions import NotFoundException, ValidationException
from app.llm.crypto import decrypt_secret, encrypt_secret
from app.models.audit import AuditLog
from app.models.notification import EmailSettings, NotificationDelivery
from app.notifications import email as mail
from app.notifications import rules as policy
from app.notifications import template as tpl_mod

logger = logging.getLogger(__name__)

SETTINGS_ID = "default"
SEVERITIES = policy.SEVERITIES
MAX_ATTEMPTS = 3
ALERTS_PER_SWEEP = 10
SWEEP_LOCK_SECONDS = 240


def _now() -> datetime:
    return datetime.now(timezone.utc)


def mask(secret: Optional[str]) -> Optional[str]:
    if not secret:
        return None
    return "••••••••" + secret[-2:] if len(secret) > 4 else "••••"


def security_for(port: int, use_tls: Optional[bool], security: Optional[str] = None) -> str:
    """EMAIL_SMTP_USE_TLS -> transport: TLS on port 465 is implicit TLS (SSL), on any other port
    STARTTLS (587 for Gmail and most providers); off is a plain connection. Older clients may still
    send ``security`` (NONE, STARTTLS or SSL) instead."""
    if use_tls is None:
        return (security or "STARTTLS").upper()
    if not use_tls:
        return "NONE"
    return "SSL" if int(port or 0) == 465 else "STARTTLS"


def routing(recipients: List[str], raw: Optional[Dict[str, Any]]) -> Dict[str, List[str]]:
    """Each recipient's alert priorities (every severity unless narrowed), keyed by the address as entered."""
    given = {str(k).strip().lower(): v for k, v in (raw or {}).items()} if isinstance(raw, dict) else {}
    out: Dict[str, List[str]] = {}
    for r in recipients:
        sevs = given.get(r.lower())
        if isinstance(sevs, list):
            picked = {str(s).upper() for s in sevs}
            out[r] = [s for s in SEVERITIES if s in picked]
        else:
            out[r] = list(SEVERITIES)
    return out


def recipients_for(row: EmailSettings, severity: str) -> List[str]:
    """The addresses that receive alerts of this severity (INFO counts as LOW)."""
    sev = severity if severity in SEVERITIES else "LOW"
    return [r for r, sevs in routing(row.recipients or [], row.recipient_severities).items() if sev in sevs]


def to_view(row: Optional[EmailSettings]) -> Dict[str, Any]:
    if row is None:
        return {"configured": False}
    password = decrypt_secret(row.password_encrypted)
    return {
        "configured": True, "host": row.host, "port": row.port, "security": row.security,
        "use_tls": row.security != "NONE", "username": row.username,
        "password_set": bool(password), "password_masked": mask(password), "from_email": row.from_email,
        "from_name": row.from_name, "recipients": row.recipients or [],
        "recipient_severities": routing(row.recipients or [], row.recipient_severities),
        "alert_severities": row.alert_severities or [],
        "enabled": row.enabled, "last_test_at": row.last_test_at, "last_test_ok": row.last_test_ok,
        "last_error": row.last_error, "updated_by": row.updated_by, "updated_at": row.updated_at,
        "rules": rules_of(row), "rules_summary": rules_summary(rules_of(row)),
    }


def rules_of(row: Optional[EmailSettings]) -> Dict[str, Any]:
    """The stored policy, or the defaults (honouring the severities chosen before rules existed)."""
    if row is not None and row.rules:
        return policy.normalize(row.rules)
    return policy.default_rules(row.alert_severities if row is not None else None)


def rules_summary(rules: Dict[str, Any]) -> List[str]:
    out = []
    for s in SEVERITIES:
        r = rules["severity"][s]
        if r["mode"] == "IMMEDIATE":
            out.append(f"{s} incidents: email immediately")
        elif r["mode"] == "REPEATED":
            out.append(f"{s} incidents: email after {r['count']} detections within {policy.window_label(r['window_minutes'])}")
    for t in rules["threats"]:
        out.append(policy._explain(t, t["name"]))
    if rules.get("critical_always", True):
        out.append("CRITICAL incidents are always emailed, whatever the threat rules say")
    return out


def _config(row: EmailSettings) -> mail.SmtpConfig:
    return mail.SmtpConfig(host=row.host, port=row.port, security=row.security, username=row.username,
                           password=decrypt_secret(row.password_encrypted), from_email=row.from_email,
                           from_name=row.from_name)


class EmailSettingsService:
    @staticmethod
    async def get(db: AsyncSession) -> Dict[str, Any]:
        return to_view(await db.get(EmailSettings, SETTINGS_ID))

    @staticmethod
    async def save_and_test(db: AsyncSession, payload: Dict[str, Any], user) -> Dict[str, Any]:
        """Send a test email with the submitted settings; store them (password encrypted) only if
        the SMTP server accepted it. A blank password keeps the stored one."""
        existing = await db.get(EmailSettings, SETTINGS_ID)
        password = payload.get("password") or (decrypt_secret(existing.password_encrypted) if existing else None)
        username = (payload.get("username") or "").strip() or None
        port = int(payload.get("port") or 0)
        cfg = mail.SmtpConfig(host=(payload.get("host") or "").strip(), port=port,
                              security=security_for(port, payload.get("use_tls"), payload.get("security")), username=username,
                              password=password if username else None,
                              from_email=(payload.get("from_email") or "").strip(),
                              from_name=(payload.get("from_name") or "SENTRIX AI").strip()[:128] or "SENTRIX AI")
        # Alert addresses: the ones submitted, else the stored ones (editing SMTP keeps them), else the From address.
        if payload.get("recipients") is not None:
            recipients = mail.clean_recipients(payload.get("recipients") or [])
            route_raw = payload.get("recipient_severities")
        else:
            recipients = list(existing.recipients or []) if existing is not None else []
            route_raw = existing.recipient_severities if existing is not None else None
        recipients = recipients or mail.clean_recipients([cfg.from_email])
        problems = mail.validate(cfg, recipients)
        if problems:
            return {"success": False, "saved": False, "error_kind": "INVALID", "error": "; ".join(problems),
                    "hint": "Fix the highlighted fields and try again.", "settings": to_view(existing)}

        test_to = mail.clean_recipients([payload.get("test_recipient")]) if payload.get("test_recipient") else recipients
        new_rules = policy.normalize(payload["rules"]) if payload.get("rules") else (
            rules_of(existing) if existing is not None else policy.default_rules(payload.get("alert_severities")))
        tpl = tpl_mod.test_email(settings.PUBLIC_APP_URL, user.username, rules_summary(new_rules), logo_url=settings.EMAIL_LOGO_URL)
        result = await mail.send(cfg, test_to, tpl["subject"], tpl["text"], tpl["html"])
        stamp = _now()
        if result["success"]:
            row = existing or EmailSettings(id=SETTINGS_ID, created_at=stamp)
            row.host, row.port, row.security, row.username = cfg.host, cfg.port, cfg.security, cfg.username
            row.password_encrypted = encrypt_secret(cfg.password) if cfg.password else None
            row.from_email, row.from_name = cfg.from_email, cfg.from_name
            row.recipients = recipients
            row.recipient_severities = routing(recipients, route_raw)
            row.rules = new_rules
            row.alert_severities = policy.emailed_severities(new_rules)
            row.enabled = bool(payload.get("enabled", True))
            row.last_test_at, row.last_test_ok, row.last_error = stamp, True, None
            row.updated_by, row.updated_at = user.username[:64], stamp
            if existing is None:
                db.add(row)
            existing = row
        db.add(AuditLog(user_id=user.id, action="EMAIL_SETTINGS_SAVE_TEST", resource_type="email_settings",
                        resource_id=SETTINGS_ID,
                        details={"host": cfg.host, "port": cfg.port, "security": cfg.security, "success": result["success"],
                                 "error_kind": result.get("error_kind"), "recipients": len(recipients),
                                 "latency_ms": result.get("latency_ms")}))
        await db.commit()
        return {**result, "saved": bool(result["success"]), "sent_to": test_to, "settings": to_view(existing)}

    @staticmethod
    async def send_test(db: AsyncSession, user, to: Optional[str] = None) -> Dict[str, Any]:
        row = await db.get(EmailSettings, SETTINGS_ID)
        if row is None:
            raise NotFoundException("Email is not configured yet")
        recipients = mail.clean_recipients([to]) if to else (row.recipients or mail.clean_recipients([row.from_email]))
        if not recipients:
            raise ValidationException("No recipients configured")
        tpl = tpl_mod.test_email(settings.PUBLIC_APP_URL, user.username, rules_summary(rules_of(row)), logo_url=settings.EMAIL_LOGO_URL)
        result = await mail.send(_config(row), recipients, tpl["subject"], tpl["text"], tpl["html"])
        row.last_test_at, row.last_test_ok = _now(), bool(result["success"])
        row.last_error = None if result["success"] else f"{result.get('error_kind')}: {result.get('error')}"
        await db.commit()
        return {**result, "saved": False, "sent_to": recipients, "settings": to_view(row)}

    @staticmethod
    async def set_enabled(db: AsyncSession, enabled: bool, user) -> Dict[str, Any]:
        row = await db.get(EmailSettings, SETTINGS_ID)
        if row is None:
            raise NotFoundException("Email is not configured yet")
        row.enabled, row.updated_by, row.updated_at = enabled, user.username[:64], _now()
        db.add(AuditLog(user_id=user.id, action="EMAIL_ALERTS_ENABLED" if enabled else "EMAIL_ALERTS_PAUSED",
                        resource_type="email_settings", resource_id=SETTINGS_ID, details={}))
        await db.commit()
        return to_view(row)

    @staticmethod
    async def save_recipients(db: AsyncSession, recipients: List[str], severities: Optional[Dict[str, Any]], user) -> Dict[str, Any]:
        """Change who receives alerts and which priorities each address gets (the SMTP connection is
        unchanged, so no test is needed; "Send test email" checks the new addresses)."""
        row = await db.get(EmailSettings, SETTINGS_ID)
        if row is None:
            raise NotFoundException("Configure and test the SMTP settings first")
        clean = mail.clean_recipients(recipients)
        if not clean:
            raise ValidationException("Add at least one recipient")
        bad = [r for r in clean if not mail.EMAIL_RE.match(r)]
        if bad:
            raise ValidationException(f"Not a valid email address: {', '.join(bad[:3])}")
        row.recipients, row.recipient_severities = clean, routing(clean, severities)
        row.updated_by, row.updated_at = user.username[:64], _now()
        db.add(AuditLog(user_id=user.id, action="EMAIL_RECIPIENTS_UPDATED", resource_type="email_settings",
                        resource_id=SETTINGS_ID,
                        details={"recipients": len(clean),
                                 "by_severity": {s: sum(s in v for v in row.recipient_severities.values()) for s in SEVERITIES}}))
        await db.commit()
        return to_view(row)

    @staticmethod
    async def save_rules(db: AsyncSession, raw: Dict[str, Any], user) -> Dict[str, Any]:
        """Change when SENTRIX emails (no SMTP test needed: the connection itself does not change)."""
        row = await db.get(EmailSettings, SETTINGS_ID)
        if row is None:
            raise NotFoundException("Configure and test the SMTP settings first")
        rules = policy.normalize(raw)
        row.rules, row.alert_severities = rules, policy.emailed_severities(rules)
        row.updated_by, row.updated_at = user.username[:64], _now()
        db.add(AuditLog(user_id=user.id, action="EMAIL_RULES_UPDATED", resource_type="email_settings", resource_id=SETTINGS_ID,
                        details={"severity": {s: rules["severity"][s]["mode"] for s in SEVERITIES},
                                 "threat_rules": len(rules["threats"]), "critical_always": rules["critical_always"]}))
        await db.commit()
        return to_view(row)

    @staticmethod
    async def preview(db: AsyncSession, kind: str = "INCIDENT_ALERT", severity: str = "CRITICAL") -> Dict[str, str]:
        """Render an alert email from the newest real report (or a sample) so admins can see the design."""
        return await _preview(db, kind, severity)

    @staticmethod
    async def delete(db: AsyncSession, user) -> None:
        row = await db.get(EmailSettings, SETTINGS_ID)
        if row is None:
            return
        await db.delete(row)
        db.add(AuditLog(user_id=user.id, action="EMAIL_SETTINGS_DELETED", resource_type="email_settings",
                        resource_id=SETTINGS_ID, details={}))
        await db.commit()

    @staticmethod
    async def deliveries(db: AsyncSession, limit: int = 20) -> List[Dict[str, Any]]:
        rows = (await db.execute(select(NotificationDelivery).order_by(NotificationDelivery.created_at.desc()).limit(limit))).scalars().all()
        return [{"id": r.id, "incident_id": r.incident_id, "kind": r.kind, "severity": r.severity, "status": r.status,
                 "recipients": r.recipients, "error": r.error, "created_at": r.created_at, "threat_name": r.threat_name,
                 "rule": r.rule, "attempts": (r.details or {}).get("attempts", 1),
                 "detections": (r.details or {}).get("detections")} for r in rows]


# ------------------------------------------------------------------------------ alert sweep
class _SweepLock:
    """A Redis lock so two sweeps never run at once (a slow SMTP server must not pile them up).
    Fails open: without Redis the sweep still runs."""

    def __init__(self, name: str = "sentrix:lock:email-alerts", ttl: int = SWEEP_LOCK_SECONDS):
        self.name, self.ttl, self.client, self.token = name, ttl, None, None

    async def __aenter__(self) -> bool:
        try:
            import uuid

            import redis.asyncio as aioredis

            self.client = aioredis.from_url(settings.REDIS_URL, socket_connect_timeout=2, socket_timeout=2)
            self.token = uuid.uuid4().hex
            return bool(await self.client.set(self.name, self.token, nx=True, ex=self.ttl))
        except Exception as exc:  # no Redis (tests, local runs): run unlocked
            logger.debug("Alert sweep lock unavailable: %s", exc)
            self.client = None
            return True

    async def __aexit__(self, *exc) -> None:
        if self.client is None:
            return
        try:
            if (await self.client.get(self.name)) in (self.token, self.token.encode()):
                await self.client.delete(self.name)
            await self.client.aclose()
        except Exception:
            pass


def _incident_dict(inc) -> Dict[str, Any]:
    return {c: getattr(inc, c) for c in ("id", "title", "severity", "status", "attack_category", "mitre_technique",
                                         "source_ip", "destination_ip", "event_count", "created_at", "updated_at")}


def _report_dict(rep) -> Optional[Dict[str, Any]]:
    if rep is None:
        return None
    return {"id": rep.id, "threat_name": rep.threat_name, "threat_key": rep.threat_key, "data": rep.data_json or {}}


async def _deliver(db: AsyncSession, row: EmailSettings, cfg: mail.SmtpConfig, existing: Optional[NotificationDelivery], *,
                   kind: str, incident_id: str, severity: str, threat_key: Optional[str], threat_name: Optional[str],
                   reason: str, email: Dict[str, str], extra: Optional[Dict[str, Any]] = None) -> bool:
    targets = recipients_for(row, severity)
    if targets:
        result = await mail.send(cfg, targets, email["subject"], email["text"], email["html"])
        status = "SENT" if result["success"] else "FAILED"
        error = None if result["success"] else f"{result.get('error_kind')}: {result.get('error')}"
    else:  # nobody takes this priority: record it once so it is not retried
        result = {"success": True, "latency_ms": 0}
        status, error = "SKIPPED", f"No recipient is set to receive {severity} alerts"
    details = {**((existing.details or {}) if existing else {}), **(extra or {}), "latency_ms": result.get("latency_ms"),
               "attempts": ((existing.details or {}).get("attempts", 1) + 1) if existing else 1}
    if existing is None:
        db.add(NotificationDelivery(incident_id=incident_id, kind=kind, severity=severity, status=status,
                                    recipients=targets, error=error, threat_key=threat_key,
                                    threat_name=threat_name, rule=reason, details=details))
    else:
        existing.status, existing.error, existing.details, existing.rule = status, error, details, reason
        existing.recipients = targets
        existing.created_at = _now()
    if status == "FAILED":
        row.last_error = error
    await db.commit()
    return status != "FAILED"


KICK_KEY = "sentrix:email-alerts:kick"
KICK_DELAY_SECONDS = 2


async def kick_email_dispatch() -> bool:
    """Queue an alert sweep a couple of seconds from now, so a new incident is emailed right away
    instead of at the next 20 s beat. One kick per window: a burst that opens five incidents queues
    one sweep, which sees all five. Never raises: the beat is the fallback."""
    try:
        import redis.asyncio as aioredis

        client = aioredis.from_url(settings.REDIS_URL, socket_connect_timeout=1, socket_timeout=1)
        try:
            if not await client.set(KICK_KEY, "1", nx=True, ex=KICK_DELAY_SECONDS):
                return False
        finally:
            await client.aclose()
        from app.workers.tasks import dispatch_email_alerts_task

        dispatch_email_alerts_task.apply_async(countdown=KICK_DELAY_SECONDS, retry=False)
        return True
    except Exception as exc:  # no Redis or broker: the beat sends it within 20 s
        logger.debug("Email kick skipped: %s", exc)
        return False


async def send_pending_alerts(session_factory) -> Dict[str, int]:
    """Apply the notification rules to recent incidents and email what is due.

    IMMEDIATE: one email per incident and severity (again if it escalates), up to 3 attempts.
    REPEATED: one summary per threat once it was detected `count` times within the window, then quiet
    for the cooldown. Only incidents active since email was configured are emailed, so configuring
    email never floods the inbox with old incidents. Runs on the `notifications` queue under a lock.
    """
    async with _SweepLock() as acquired:
        if not acquired:
            return {"sent": 0, "skipped": 1}
        return await _sweep(session_factory)


async def _sweep(session_factory) -> Dict[str, int]:
    from app.models.incident import Incident
    from app.models.report import Report

    out = {"sent": 0, "failed": 0, "repeat": 0}
    async with session_factory() as db:
        row = await db.get(EmailSettings, SETTINGS_ID)
        if row is None or not row.enabled or not row.recipients:
            return out
        rules = rules_of(row)
        now = _now()
        longest = max([rules["severity"][s]["window_minutes"] for s in SEVERITIES] + [t["window_minutes"] for t in rules["threats"]] + [24 * 60])
        live_since = max(row.created_at, now - timedelta(hours=24))
        incidents = (await db.execute(
            select(Incident).where(Incident.updated_at >= now - timedelta(minutes=longest))
            .order_by(Incident.updated_at.desc()).limit(300))).scalars().all()
        if not incidents:
            return out
        ids = [i.id for i in incidents]
        reports = {r.incident_id: r for r in (await db.execute(
            select(Report).where(and_(Report.source == "AUTO", Report.incident_id.in_(ids))))).scalars().all()}
        deliveries = {(d.incident_id, d.kind, d.severity): d for d in (await db.execute(
            select(NotificationDelivery).where(NotificationDelivery.incident_id.in_(ids)))).scalars().all()}
        cfg = _config(row)
        groups: Dict[str, Dict[str, Any]] = {}
        budget = ALERTS_PER_SWEEP

        for inc in incidents:
            rep = reports.get(inc.id)
            learned_key = rep.threat_key if rep else None
            group_key = learned_key or inc.mitre_technique or inc.attack_category or "UNKNOWN"
            name = tpl_mod.pretty((rep.threat_name if rep else None) or inc.attack_category or "Attack")
            rule = policy.rule_for(inc.severity, learned_key, rules)
            if rule["mode"] == "IMMEDIATE":
                if inc.updated_at < live_since or budget <= 0:
                    continue
                d = deliveries.get((inc.id, "INCIDENT_ALERT", inc.severity))
                if d is not None and (d.status in ("SENT", "SKIPPED") or (d.details or {}).get("attempts", 1) >= MAX_ATTEMPTS):
                    continue
                email = tpl_mod.incident_alert(_incident_dict(inc), _report_dict(rep), settings.PUBLIC_APP_URL,
                                               reason=rule["reason"], logo_url=settings.EMAIL_LOGO_URL)
                ok = await _deliver(db, row, cfg, d, kind="INCIDENT_ALERT", incident_id=inc.id, severity=inc.severity,
                                    threat_key=group_key, threat_name=name, reason=rule["reason"], email=email)
                out["sent" if ok else "failed"] += 1
                budget -= 1
            elif rule["mode"] == "REPEATED":
                g = groups.setdefault(group_key, {"rule": rule, "name": name, "items": []})
                g["items"].append((inc, rep))

        for key, g in groups.items():
            if budget <= 0:
                break
            rule = g["rule"]
            cutoff = now - timedelta(minutes=rule["window_minutes"])
            items = [(i, r) for i, r in g["items"] if ((r.last_seen if r and r.last_seen else None) or i.updated_at) >= cutoff]
            if not items or max(i.updated_at for i, _ in items) < row.created_at:
                continue
            detections = sum(int((r.event_count if r and r.event_count else None) or i.event_count or 1) for i, r in items)
            last_sent = (await db.execute(
                select(NotificationDelivery.created_at).where(and_(
                    NotificationDelivery.kind == "REPEAT_ALERT", NotificationDelivery.threat_key == key,
                    NotificationDelivery.status == "SENT")).order_by(NotificationDelivery.created_at.desc()).limit(1))).scalar_one_or_none()
            age = (now - last_sent).total_seconds() / 60 if last_sent else None
            if not policy.repeat_due(detections, rule, age, rules["cooldown_minutes"]):
                continue
            latest_inc, latest_rep = items[0]
            sev = min((i.severity for i, _ in items), key=lambda s: SEVERITIES.index(s) if s in SEVERITIES else 9)
            d = deliveries.get((latest_inc.id, "REPEAT_ALERT", sev))
            if d is not None and (d.status in ("SENT", "SKIPPED") or (d.details or {}).get("attempts", 1) >= MAX_ATTEMPTS):
                continue
            window_text = policy.window_label(rule["window_minutes"])
            reason = f"{rule['reason']} ({detections} detections in the last {window_text})"
            rows = [{**_incident_dict(i), "first_seen": r.first_seen if r else None, "last_seen": r.last_seen if r else None,
                     "event_count": (r.event_count if r else None) or i.event_count,
                     "status_codes": ((r.data_json or {}).get("status_codes") if r else None) or {}} for i, r in items]
            email = tpl_mod.repeat_alert(g["name"], sev, rows, detections, rule["window_minutes"], _report_dict(latest_rep),
                                         settings.PUBLIC_APP_URL, reason=reason, window_text=window_text,
                                         logo_url=settings.EMAIL_LOGO_URL)
            ok = await _deliver(db, row, cfg, d, kind="REPEAT_ALERT", incident_id=latest_inc.id, severity=sev, threat_key=key,
                                threat_name=g["name"], reason=reason, email=email,
                                extra={"detections": detections, "incidents": [i.id for i, _ in items][:50],
                                       "window_minutes": rule["window_minutes"]})
            out["sent" if ok else "failed"] += 1
            out["repeat"] += 1
            budget -= 1
    return out


# ------------------------------------------------------------------------------ preview & activity
_SAMPLE_DATA: Dict[str, Any] = {
    "summary": "SQL injection activity from 198.51.100.7 against 10.0.3.50:443: 11 events over 74 min, 11 answered with 4xx/5xx. "
               "5 learned detections fired. Status: NEW, response awaiting analyst approval.",
    "threat": {"key": "SQL_INJECTION", "name": "SQL injection"},
    "window": {"first_seen": "2026-12-15T11:09:00+00:00", "last_seen": "2026-12-15T12:23:21+00:00", "duration_seconds": 4441},
    "counts": {"events": 11, "sources": 1, "targets": 1, "detections": 5, "errors": 11},
    "sources": [{"ip": "198.51.100.7", "events": 11, "first_seen": "2026-12-15T11:09:00+00:00", "last_seen": "2026-12-15T12:23:21+00:00"}],
    "targets": [{"target": "10.0.3.50:443", "events": 11}],
    "status_codes": {"403": 9, "500": 2},
    "detections": [{"name": "SQL injection tool user agent", "hits": 11, "confidence": 0.9},
                   {"name": "SQL UNION-based injection", "hits": 2, "confidence": 0.86}],
    "logs": [{"time": "2026-12-15T12:23:21+00:00", "source_ip": "198.51.100.7", "status": 403, "path": "/api/products?q=shoes'+UNION+SELECT+NULL--",
              "line": "GET /api/products?q=shoes'+UNION+SELECT+NULL-- 403 \"sqlmap/1.8\"", "highlights": [[27, 39], [52, 58]],
              "matched": ["SQL UNION-based injection", "SQL injection tool user agent"]}],
    "recommendations": [{"phase": "containment", "description": "Block 198.51.100.7 at the edge (simulated rule)."},
                        {"phase": "eradication", "description": "Patch input handling on /api/products and rotate exposed credentials."},
                        {"phase": "recovery", "description": "Verify the database integrity and watch for the same signature for 48 hours."}],
}


async def _preview(db: AsyncSession, kind: str, severity: str) -> Dict[str, str]:
    from app.models.incident import Incident
    from app.models.report import Report

    sev = severity if severity in SEVERITIES else "CRITICAL"
    row = await db.get(EmailSettings, SETTINGS_ID)
    rules = rules_of(row)
    rep = (await db.execute(select(Report).where(and_(Report.source == "AUTO", Report.severity == sev))
                            .order_by(Report.updated_at.desc()).limit(1))).scalar_one_or_none()
    inc = await db.get(Incident, rep.incident_id) if rep is not None and rep.incident_id else None
    if inc is not None:
        incident, report = _incident_dict(inc), _report_dict(rep)
    else:
        incident = {"id": "INC-2026-0001", "title": "SQL injection from 198.51.100.7", "severity": sev, "status": "NEW",
                    "attack_category": "INITIAL_ACCESS", "mitre_technique": "T1190", "source_ip": "198.51.100.7",
                    "destination_ip": "10.0.3.50", "event_count": 11}
        report = {"id": "auto-INC-2026-0001", "threat_name": "SQL injection", "data": _SAMPLE_DATA}
    reason = policy.rule_for(sev, (report or {}).get("threat_key"), rules)["reason"]
    if kind == "REPEAT_ALERT":
        r = rules["severity"][sev]
        win = r["window_minutes"]
        rows = [{**incident, "id": f"{incident['id']}", "last_seen": (report.get("data") or {}).get("window", {}).get("last_seen"),
                 "status_codes": (report.get("data") or {}).get("status_codes") or {}}]
        detections = max(r["count"], int(incident.get("event_count") or 1))
        return tpl_mod.repeat_alert(report.get("threat_name") or "SQL injection", sev, rows, detections, win, report,
                                    settings.PUBLIC_APP_URL, reason=f"{sev} incidents: email after {r['count']} detections within {policy.window_label(win)}",
                                    window_text=policy.window_label(win), logo_url=settings.EMAIL_LOGO_URL)
    if kind == "TEST":
        return tpl_mod.test_email(settings.PUBLIC_APP_URL, "admin", rules_summary(rules), logo_url=settings.EMAIL_LOGO_URL)
    incident = {**incident, "severity": sev}
    return tpl_mod.incident_alert(incident, report, settings.PUBLIC_APP_URL, reason=reason, logo_url=settings.EMAIL_LOGO_URL)


async def activity(db: AsyncSession, minutes: int = 60, limit: int = 12) -> Dict[str, Any]:
    """What the notification service did recently, for the Agent Floor animation.
    No addresses: any signed-in user may see that an alert went out, not to whom."""
    from app.models.report import Report

    since = _now() - timedelta(minutes=minutes)
    row = await db.get(EmailSettings, SETTINGS_ID)
    # every outcome (SENT, FAILED, SKIPPED): the floor acts out sent and bounced emails only, and its
    # Detected list says per incident whether an alert went out
    sent = (await db.execute(select(NotificationDelivery).where(NotificationDelivery.created_at >= since)
                             .order_by(NotificationDelivery.created_at.desc()).limit(limit))).scalars().all()
    reps = (await db.execute(select(Report).where(and_(Report.source == "AUTO", Report.created_at >= since,
                                                       Report.severity.in_(["CRITICAL", "HIGH"])))
                             .order_by(Report.created_at.desc()).limit(limit))).scalars().all()
    return {
        "email": {"configured": row is not None, "enabled": bool(row and row.enabled and row.recipients)},
        "deliveries": [{"id": d.id, "kind": d.kind, "incident_id": d.incident_id, "severity": d.severity, "status": d.status,
                        "threat_name": d.threat_name, "recipients": len(d.recipients or []), "rule": d.rule,
                        "detections": (d.details or {}).get("detections"), "error_kind": (d.error or "").split(":")[0] or None,
                        "at": d.created_at} for d in sent],
        "reports": [{"id": r.id, "incident_id": r.incident_id, "severity": r.severity, "threat_name": r.threat_name,
                     "source_ips": (r.source_ips or [])[:3], "event_count": r.event_count, "at": r.created_at} for r in reps],
    }
