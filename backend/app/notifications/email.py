"""SMTP delivery (no third-party mail service, no extra dependency). Templates: template.py."""
from __future__ import annotations

import asyncio
import html
import re
import smtplib
import socket
import ssl
import time
from dataclasses import dataclass
from email.message import EmailMessage
from email.utils import formataddr, make_msgid
from typing import Any, Dict, List, Optional, Sequence

SECURITY_MODES = ("NONE", "STARTTLS", "SSL")
EMAIL_RE = re.compile(r"^[^@\s<>\"']{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,}$")
HOST_RE = re.compile(r"^[A-Za-z0-9.-]{1,253}$")
SMTP_TIMEOUT = 15


@dataclass
class SmtpConfig:
    host: str
    port: int
    security: str = "STARTTLS"
    username: Optional[str] = None
    password: Optional[str] = None
    from_email: str = ""
    from_name: str = "SENTRIX AI"


def clean_recipients(values: Sequence[str]) -> List[str]:
    out: List[str] = []
    for v in values or []:
        for part in re.split(r"[,;\s]+", str(v)):
            p = part.strip()
            if p and p.lower() not in {o.lower() for o in out}:
                out.append(p)
    return out[:25]


def validate(cfg: SmtpConfig, recipients: Sequence[str]) -> List[str]:
    """Problems that make sending pointless (shown next to the fields)."""
    problems: List[str] = []
    if not HOST_RE.match(cfg.host or ""):
        problems.append("SMTP host is not a valid host name")
    if not (1 <= int(cfg.port or 0) <= 65535):
        problems.append("Port must be between 1 and 65535")
    if cfg.security not in SECURITY_MODES:
        problems.append("Security must be NONE, STARTTLS or SSL")
    if not EMAIL_RE.match(cfg.from_email or ""):
        problems.append("From address is not a valid email address")
    if not recipients:
        problems.append("Add at least one recipient")
    bad = [r for r in recipients if not EMAIL_RE.match(r)]
    if bad:
        problems.append(f"Not a valid email address: {', '.join(bad[:3])}")
    if cfg.username and not cfg.password:
        problems.append("A username needs a password")
    return problems


def build_message(cfg: SmtpConfig, to: Sequence[str], subject: str, text: str, html_body: Optional[str] = None) -> EmailMessage:
    msg = EmailMessage()
    msg["Subject"] = subject[:200]
    msg["From"] = formataddr((cfg.from_name or "SENTRIX AI", cfg.from_email))
    msg["To"] = ", ".join(to)
    msg["Message-ID"] = make_msgid(domain=(cfg.from_email.split("@")[-1] or "sentrix.local"))
    msg["X-SENTRIX"] = "notification"
    msg.set_content(text)
    if html_body:
        msg.add_alternative(html_body, subtype="html")
    return msg


def _classify(exc: BaseException) -> str:
    if isinstance(exc, smtplib.SMTPAuthenticationError):
        return "AUTHENTICATION"
    if isinstance(exc, smtplib.SMTPRecipientsRefused):
        return "RECIPIENT_REFUSED"
    if isinstance(exc, smtplib.SMTPSenderRefused):
        return "SENDER_REFUSED"
    if isinstance(exc, (ssl.SSLError, smtplib.SMTPNotSupportedError)):
        return "TLS"
    if isinstance(exc, (socket.timeout, TimeoutError)):
        return "TIMEOUT"
    if isinstance(exc, (smtplib.SMTPConnectError, smtplib.SMTPServerDisconnected, ConnectionError, socket.gaierror, OSError)):
        return "CONNECTION"
    return "SMTP_ERROR"


HINTS = {
    "AUTHENTICATION": "The server rejected the username or password. Gmail and Microsoft 365 need an app password.",
    "CONNECTION": "Could not reach the SMTP server. Check the host and port (587 STARTTLS, 465 SSL, 25 none) and that the server is reachable from the backend.",
    "TIMEOUT": "The SMTP server did not answer in time. Check the host, port and firewall.",
    "TLS": "TLS failed. Try STARTTLS on port 587 or SSL on port 465.",
    "RECIPIENT_REFUSED": "The server refused a recipient address.",
    "SENDER_REFUSED": "The server refused the From address. Many providers only allow the account's own address.",
    "SMTP_ERROR": "The SMTP server returned an error.",
}


def send_sync(cfg: SmtpConfig, to: Sequence[str], msg: EmailMessage, timeout: int = SMTP_TIMEOUT) -> Dict[str, Any]:
    started = time.perf_counter()
    try:
        context = ssl.create_default_context()
        if cfg.security == "SSL":
            client: smtplib.SMTP = smtplib.SMTP_SSL(cfg.host, int(cfg.port), timeout=timeout, context=context)
        else:
            client = smtplib.SMTP(cfg.host, int(cfg.port), timeout=timeout)
        with client:
            client.ehlo()
            if cfg.security == "STARTTLS":
                client.starttls(context=context)
                client.ehlo()
            if cfg.username:
                client.login(cfg.username, cfg.password or "")
            refused = client.send_message(msg, from_addr=cfg.from_email, to_addrs=list(to))
        return {"success": True, "latency_ms": int((time.perf_counter() - started) * 1000),
                "refused": sorted(refused or {})}
    except Exception as exc:  # every failure is reported, never raised
        kind = _classify(exc)
        detail = str(exc) or exc.__class__.__name__
        if isinstance(exc, smtplib.SMTPResponseException):
            detail = f"{exc.smtp_code} {exc.smtp_error.decode(errors='replace') if isinstance(exc.smtp_error, bytes) else exc.smtp_error}"
        return {"success": False, "latency_ms": int((time.perf_counter() - started) * 1000), "error_kind": kind,
                "error": detail[:400], "hint": HINTS[kind]}


async def send(cfg: SmtpConfig, to: Sequence[str], subject: str, text: str, html_body: Optional[str] = None) -> Dict[str, Any]:
    msg = build_message(cfg, to, subject, text, html_body)
    return await asyncio.to_thread(send_sync, cfg, list(to), msg)


# Templates live in app/notifications/template.py.
