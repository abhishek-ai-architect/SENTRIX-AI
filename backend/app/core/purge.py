"""Administrator "Delete all" for operational data: security events, incidents, agent runs.

Each wipe runs in one transaction, removes the page's records plus records that only exist
because of them, and leaves an audit-log entry with the counts. Learned threat patterns keep
their track record (verdicts already applied stay applied); reports keep their content with
the incident link cleared by the foreign key (ON DELETE SET NULL).
"""
from __future__ import annotations

from typing import Dict

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ForbiddenException, ValidationException
from app.models.agent_run import AgentRun
from app.models.audit import AuditLog
from app.models.event import SecurityEvent
from app.models.incident import Incident, IncidentEvent
from app.models.report import Report
from app.models.user import User

CONFIRM_PHRASE = "DELETE ALL"


def check_wipe_allowed(user: User, confirm: str) -> None:
    if user.role != "admin":
        raise ForbiddenException("Only an administrator can delete all records")
    if confirm != CONFIRM_PHRASE:
        raise ValidationException(f"Pass confirm={CONFIRM_PHRASE} to delete all records")


async def _count(db: AsyncSession, column, *where) -> int:
    return int((await db.execute(select(func.count(column)).where(*where))).scalar_one())


async def _audit(db: AsyncSession, user: User, action: str, resource_type: str, counts: Dict[str, int]) -> None:
    db.add(AuditLog(user_id=user.id, action=action, resource_type=resource_type, resource_id="*", details=counts))


async def delete_all_events(db: AsyncSession, user: User) -> Dict[str, int]:
    """Every security event and its incident links. Incidents themselves are kept."""
    counts = {
        "events": await _count(db, SecurityEvent.id),
        "incident_links": await _count(db, IncidentEvent.event_id),
    }
    await db.execute(delete(IncidentEvent))
    await db.execute(delete(SecurityEvent))
    await _audit(db, user, "SECURITY_EVENTS_DELETED_ALL", "security_event", counts)
    await db.commit()
    return counts


async def delete_all_incidents(db: AsyncSession, user: User) -> Dict[str, int]:
    """Every incident, its event links and the agent runs that investigated it.
    Security events are kept; reports keep their text but lose the incident link."""
    counts = {
        "incidents": await _count(db, Incident.id),
        "incident_links": await _count(db, IncidentEvent.event_id),
        "agent_runs": await _count(db, AgentRun.id, AgentRun.incident_id.is_not(None)),
        "reports_unlinked": await _count(db, Report.id, Report.incident_id.is_not(None)),
    }
    await db.execute(delete(AgentRun).where(AgentRun.incident_id.is_not(None)))
    await db.execute(delete(IncidentEvent))
    await db.execute(delete(Incident))
    await _audit(db, user, "INCIDENTS_DELETED_ALL", "incident", counts)
    await db.commit()
    return counts


async def delete_all_agent_runs(db: AsyncSession, user: User) -> Dict[str, int]:
    """Every agent run (triage, investigation, response). Incidents keep their summaries."""
    counts = {"agent_runs": await _count(db, AgentRun.id)}
    await db.execute(delete(AgentRun))
    await _audit(db, user, "AGENT_RUNS_DELETED_ALL", "agent_run", counts)
    await db.commit()
    return counts
