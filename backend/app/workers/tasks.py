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
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    from app.core.config import settings
    from app.learning.coverage import EVENT_REQUIREMENTS, evaluate, load_rows

    status = AttackSimulator.get_status()
    if not status.get("is_running", False):
        return "Simulator inactive"
    scenario = status.get("active_scenario") or "BRUTE_FORCE"
    # Beat fires every 15 s: emit rate/4 events per tick to honour the configured rate.
    per_tick = max(1, round(int(status.get("rate_per_minute") or 12) / 4))

    async def _generate():
        # NullPool: asyncio.run() opens a new loop per task and pooled connections cannot cross loops.
        from app.realtime.publisher import RealtimePublisher

        RealtimePublisher._redis_client = None  # its connection belongs to the previous task's loop
        engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
        try:
            factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
            from app.learning.matcher import matcher

            try:
                await matcher.refresh_with(factory)
            except Exception as exc:
                logger.debug("Learned patterns not refreshed: %s", exc)
            async with factory() as session:
                requirement = EVENT_REQUIREMENTS.get(scenario)
                if requirement is None or not evaluate(await load_rows(session), requirement).is_known:
                    AttackSimulator.set_running(False)
                    logger.info("Auto feeder stopped: %s is no longer a learned attack", scenario)
                    return "Scenario no longer learned; feeder stopped"
                created = []
                for event_in in AttackSimulator.generate_burst(scenario, count=per_tick):
                    event, incident = await EventService.ingest_event(session, event_in)
                    created.append({"event_id": event.id, "incident_id": incident.id if incident else None})
                logger.info("Auto feeder generated %d %s events", len(created), scenario)
                return created
        finally:
            await engine.dispose()
            if RealtimePublisher._redis_client is not None:
                await RealtimePublisher._redis_client.aclose()
                RealtimePublisher._redis_client = None

    return asyncio.run(_generate())



@celery_app.task(
    name="app.workers.tasks.train_knowledge_document_task",
    time_limit=3600,
    soft_time_limit=3540,
    acks_late=True,
)
def train_knowledge_document_task(document_id: str, force_heuristic: bool = False):
    """Run the RAG ingestion pipeline (chunk -> embed -> graph -> index) for one document.

    A dedicated NullPool engine is created per run: asyncio.run() starts a fresh event loop
    each time and pooled asyncpg connections cannot cross event loops.
    """
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    from app.core.config import settings
    from app.rag.pipeline import train_document

    async def _run():
        engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
        try:
            factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
            return await train_document(document_id, factory, force_heuristic=force_heuristic)
        finally:
            await engine.dispose()

    return asyncio.run(_run())
