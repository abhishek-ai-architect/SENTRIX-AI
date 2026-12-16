"""Email notifications: the SMTP configuration (one row) and a log of what was sent."""
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
import uuid

from sqlalchemy import Boolean, DateTime, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


def _now() -> datetime:
    return datetime.now(timezone.utc)


class EmailSettings(Base):
    """SMTP settings. Saved only after a test email was delivered; the password is encrypted."""
    __tablename__ = "email_settings"

    id: Mapped[str] = mapped_column(String(16), primary_key=True, default="default")
    host: Mapped[str] = mapped_column(String(255), nullable=False)
    port: Mapped[int] = mapped_column(Integer, nullable=False)
    security: Mapped[str] = mapped_column(String(16), nullable=False, default="STARTTLS")  # NONE | STARTTLS | SSL
    username: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    password_encrypted: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    from_email: Mapped[str] = mapped_column(String(255), nullable=False)
    from_name: Mapped[str] = mapped_column(String(128), nullable=False, default="SENTRIX AI")
    recipients: Mapped[List[str]] = mapped_column(JSONB, nullable=False, default=list)
    # Which alert priorities each recipient receives: {"ops@x.io": ["CRITICAL", "HIGH"]}; a recipient
    # missing from the map receives every severity (migration 0008_recipient_severities).
    recipient_severities: Mapped[Optional[Dict[str, List[str]]]] = mapped_column(JSONB, nullable=True)
    alert_severities: Mapped[List[str]] = mapped_column(JSONB, nullable=False, default=lambda: ["CRITICAL", "HIGH"])
    # Notification policy (app/notifications/rules.py): per-severity defaults and per-threat overrides.
    rules: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSONB, nullable=True)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    last_test_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_test_ok: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    last_error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    updated_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)


class NotificationDelivery(Base):
    """One email per incident and severity, so an alert is sent once (and again if it escalates)."""
    __tablename__ = "notification_deliveries"
    __table_args__ = (UniqueConstraint("incident_id", "kind", "severity", name="uq_notification_once"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    incident_id: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    kind: Mapped[str] = mapped_column(String(32), nullable=False, default="INCIDENT_ALERT")  # INCIDENT_ALERT | REPEAT_ALERT
    severity: Mapped[str] = mapped_column(String(16), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False)  # SENT | FAILED | SKIPPED
    recipients: Mapped[List[str]] = mapped_column(JSONB, nullable=False, default=list)
    error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    threat_key: Mapped[Optional[str]] = mapped_column(String(128), nullable=True, index=True)
    threat_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    rule: Mapped[Optional[str]] = mapped_column(Text, nullable=True)  # why it was sent, in words
    details: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSONB, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False, index=True)
