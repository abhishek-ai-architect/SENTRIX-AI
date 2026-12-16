from typing import Any, Dict, List, Literal, Optional

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_admin, get_current_user
from app.core.database import get_db
from app.models.user import User
from app.notifications import service as notification_service
from app.notifications.service import EmailSettingsService

router = APIRouter(prefix="/settings/email", tags=["Email Notifications"])


class EmailSettingsRequest(BaseModel):
    host: str = Field(..., max_length=255)
    port: int = Field(587, ge=1, le=65535)
    use_tls: Optional[bool] = Field(None, description="EMAIL_SMTP_USE_TLS: STARTTLS (or implicit TLS on port 465); false = plain")
    security: Optional[str] = Field(None, description="Legacy: NONE, STARTTLS or SSL (use_tls takes precedence)")
    username: Optional[str] = Field(None, max_length=255)
    password: Optional[str] = Field(None, max_length=512, description="Leave empty to keep the stored password")
    from_email: str = Field(..., max_length=255)
    from_name: str = Field("SENTRIX AI", max_length=128)
    recipients: Optional[List[str]] = Field(None, description="Alert addresses; omitted keeps the stored ones (else from_email)")
    recipient_severities: Optional[Dict[str, List[str]]] = Field(None, description="Alert priorities per address")
    alert_severities: Optional[List[str]] = Field(None, description="Legacy: severities to email immediately (use rules)")
    rules: Optional[Dict[str, Any]] = Field(None, description="Notification rules; omitted keeps the current (or default) rules")
    enabled: bool = True
    test_recipient: Optional[str] = Field(None, max_length=255, description="Optional; the test goes to from_email when omitted")


class TestRequest(BaseModel):
    to: Optional[str] = Field(None, max_length=255)


class EnabledRequest(BaseModel):
    enabled: bool


class RuleIn(BaseModel):
    mode: Literal["IMMEDIATE", "REPEATED", "OFF"]
    count: int = Field(3, ge=1, le=1000)
    window_minutes: int = Field(60, ge=1, le=10080)


class ThreatRuleIn(RuleIn):
    key: str = Field(..., min_length=1, max_length=128)
    name: str = Field("", max_length=200)


class RecipientsRequest(BaseModel):
    recipients: List[str] = Field(..., min_length=1, max_length=25)
    recipient_severities: Dict[str, List[Literal["CRITICAL", "HIGH", "MEDIUM", "LOW"]]] = Field(
        default_factory=dict, description="Alert priorities per address; an address left out receives every severity")


class RulesRequest(BaseModel):
    severity: Dict[Literal["CRITICAL", "HIGH", "MEDIUM", "LOW"], RuleIn]
    threats: List[ThreatRuleIn] = Field(default_factory=list, max_length=100)
    cooldown_minutes: int = Field(60, ge=5, le=10080)
    critical_always: bool = True


@router.get("")
async def get_email_settings(current_admin: User = Depends(get_current_admin), db: AsyncSession = Depends(get_db)):
    """Current SMTP settings (password masked)."""
    return await EmailSettingsService.get(db)


@router.post("/save-test")
async def save_and_test_email_settings(payload: EmailSettingsRequest, current_admin: User = Depends(get_current_admin),
                                       db: AsyncSession = Depends(get_db)):
    """Send a test email with these settings; they are stored (password encrypted) only if it was delivered."""
    return await EmailSettingsService.save_and_test(db, payload.model_dump(), current_admin)


@router.post("/test")
async def send_test_email(payload: TestRequest, current_admin: User = Depends(get_current_admin),
                          db: AsyncSession = Depends(get_db)):
    """Send a test email with the stored settings."""
    return await EmailSettingsService.send_test(db, current_admin, payload.to)


@router.post("/enabled")
async def set_email_alerts_enabled(payload: EnabledRequest, current_admin: User = Depends(get_current_admin),
                                   db: AsyncSession = Depends(get_db)):
    """Pause or resume incident alert emails without changing the settings."""
    return await EmailSettingsService.set_enabled(db, payload.enabled, current_admin)


@router.put("/recipients")
async def save_alert_recipients(payload: RecipientsRequest, current_admin: User = Depends(get_current_admin),
                                db: AsyncSession = Depends(get_db)):
    """Who receives alert emails, and which priorities (CRITICAL, HIGH, MEDIUM, LOW) each address gets."""
    return await EmailSettingsService.save_recipients(db, payload.recipients, payload.recipient_severities, current_admin)


@router.put("/rules")
async def save_notification_rules(payload: RulesRequest, current_admin: User = Depends(get_current_admin),
                                  db: AsyncSession = Depends(get_db)):
    """When SENTRIX emails: per-severity defaults (immediately, after repeated detections, or never) and per-threat overrides."""
    return await EmailSettingsService.save_rules(db, payload.model_dump(), current_admin)


@router.get("/preview")
async def preview_alert_email(kind: Literal["INCIDENT_ALERT", "REPEAT_ALERT", "TEST"] = "INCIDENT_ALERT",
                              severity: Literal["CRITICAL", "HIGH", "MEDIUM", "LOW"] = "CRITICAL",
                              current_admin: User = Depends(get_current_admin), db: AsyncSession = Depends(get_db)):
    """The alert email as recipients see it ({subject, html, text}), built from the newest real report of that
    severity (or a sample). Show the html in a sandboxed frame."""
    return await EmailSettingsService.preview(db, kind, severity)


@router.get("/deliveries")
async def list_email_deliveries(current_admin: User = Depends(get_current_admin), db: AsyncSession = Depends(get_db)):
    """The latest alert emails and whether they were delivered."""
    return await EmailSettingsService.deliveries(db)


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
async def delete_email_settings(current_admin: User = Depends(get_current_admin), db: AsyncSession = Depends(get_db)):
    """Remove the SMTP settings and the encrypted password."""
    await EmailSettingsService.delete(db, current_admin)


activity_router = APIRouter(prefix="/notifications", tags=["Email Notifications"])


@activity_router.get("/activity")
async def notification_activity(minutes: int = Query(60, ge=1, le=1440), current_user: User = Depends(get_current_user),
                                db: AsyncSession = Depends(get_db)):
    """Recent alert emails and attack reports (no addresses), for the Agent Floor."""
    return await notification_service.activity(db, minutes)
