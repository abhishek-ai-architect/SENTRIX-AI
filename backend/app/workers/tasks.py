import asyncio
from datetime import datetime, timezone
import logging
from sqlalchemy import delete

from app.core.database import AsyncSessionLocal
from app.events.service import EventService
from app.events.simulator import AttackSimulator
from app.models.session import RefreshSession
from app.workers.celery_app import celery_app

logger = logging.getLogger(__name__)


@celery_app.task(name="app.workers.tasks.clean_expired_sessions_task")
def clean_expired_sessions_task():
    """Celery Beat task: purge expired and revoked refresh sessions."""
    async def _clean():
        async with AsyncSessionLocal() as session:
            now = datetime.now(timezone.utc)
            stmt = delete(RefreshSession).where(
                (RefreshSession.expires_at < now) | (RefreshSession.revoked_at != None)
            )
            result = await session.execute(stmt)
            await session.commit()
            logger.info(f"Cleaned {result.rowcount} expired/revoked sessions.")
            return result.rowcount

    return asyncio.run(_clean())


@celery_app.task(name="app.workers.tasks.simulate_events_task")
def simulate_events_task():
    """Celery Beat task: generate simulated event if simulator is active."""
    status = AttackSimulator.get_status()
    if not status.get("is_running", False):
        return "Simulator inactive"

    async def _generate():
        async with AsyncSessionLocal() as session:
            event_in = AttackSimulator.generate_single_event()
            event, incident = await EventService.ingest_event(session, event_in)
            logger.info(f"Simulated event {event.id} generated ({event.event_type})")
            return {"event_id": event.id, "incident_id": incident.id if incident else None}

    return asyncio.run(_generate())

