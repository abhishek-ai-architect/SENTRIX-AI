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


def _run_loop(coro_fn):
    """Run a task coroutine in a fresh event loop.

    Every task gets a new loop (asyncio.run), but the app's shared engine keeps pooled asyncpg
    connections bound to the loop that opened them. Code that uses the shared engine inside a
    task (the AI provider lookup, for one) would then fail on the next task in the same worker
    process, and the provider lookup silently fell back to offline mode. Forgetting the pool
    before and after each task (without touching the stale connections) prevents that.
    """
    async def _wrapped():
        await _forget_shared_pool()
        try:
            return await coro_fn()
        finally:
            await _forget_shared_pool()

    return asyncio.run(_wrapped())


async def _forget_shared_pool() -> None:
    try:
        from app.core.database import engine as shared_engine

        await shared_engine.dispose(close=False)
    except Exception as exc:  # pragma: no cover - never block a task on pool housekeeping
        logger.debug("Shared pool reset skipped: %s", exc)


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

    return _run_loop(_clean)


@celery_app.task(name="app.workers.tasks.simulate_events_task")
def simulate_events_task():
    """Celery Beat task: generate simulated events from the active approved emulation."""
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    from app.core.config import settings
    from app.learning.coverage import threat_coverage

    status = AttackSimulator.get_status()
    if not status.get("is_running", False):
        return "Simulator inactive"
    scenario = status.get("active_scenario")
    # Beat fires every 15 s: emit rate/4 events per tick to honour the configured rate.
    per_tick = max(1, round(int(status.get("rate_per_minute") or 12) / 4))

    async def _generate():
        # NullPool: asyncio.run() opens a new loop per task and pooled connections cannot cross loops.
        from app.realtime.publisher import RealtimePublisher

        RealtimePublisher._redis_client = None  # its connection belongs to the previous task's loop
        engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
        try:
            factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
            from app.emulation.registry import pool, registry
            from app.learning.matcher import matcher

            try:
                await matcher.refresh_with(factory)
            except Exception as exc:
                logger.debug("Learned patterns not refreshed: %s", exc)
            await registry.refresh_with(factory)
            emu = registry.get("EVENT", scenario or "")
            async with factory() as session:
                cov = (await threat_coverage(session)).get(scenario or "")
                if emu is None or cov is None or not cov.is_known:
                    AttackSimulator.set_running(False)
                    logger.info("Auto feeder stopped: %s is no longer a learned attack with an approved emulation",
                                scenario)
                    return "Scenario no longer learned; feeder stopped"
                try:
                    events = await AttackSimulator.generate_burst(emu, count=per_tick, pool=pool)
                except RuntimeError as exc:
                    logger.warning("Auto feeder could not run %s: %s", scenario, exc)
                    return f"Emulation failed: {exc}"
                created = []
                for event_in in events:
                    event, incident = await EventService.ingest_event(session, event_in)
                    created.append({"event_id": event.id, "incident_id": incident.id if incident else None})
                logger.info("Auto feeder generated %d %s events", len(created), scenario)
                return created
        finally:
            await engine.dispose()
            if RealtimePublisher._redis_client is not None:
                await RealtimePublisher._redis_client.aclose()
                RealtimePublisher._redis_client = None

    return _run_loop(_generate)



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

    return _run_loop(_run)


# ------------------------------------------------------------------------------ threat emulation lab
def _run_emulation(fn, *args, **kwargs):
    """Run an emulation pipeline coroutine on its own NullPool engine; the live matcher is
    refreshed afterwards so detections the pipeline added take effect in this worker too."""
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    from app.core.config import settings

    async def _run():
        from app.realtime.publisher import RealtimePublisher

        RealtimePublisher._redis_client = None
        engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
        try:
            factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
            from app.threats.catalog import refresh as refresh_catalog

            async with factory() as session:
                await refresh_catalog(session)
            result = await fn(factory, *args, **kwargs)
            from app.learning.matcher import matcher

            try:
                await matcher.refresh_with(factory)
            except Exception as exc:
                logger.debug("Learned patterns not refreshed: %s", exc)
            return result
        finally:
            await engine.dispose()
            if RealtimePublisher._redis_client is not None:
                await RealtimePublisher._redis_client.aclose()
                RealtimePublisher._redis_client = None

    return _run_loop(_run)


_EMULATION_TASK = dict(time_limit=1800, soft_time_limit=1740, acks_late=True)


@celery_app.task(name="app.workers.tasks.build_emulations_task", **_EMULATION_TASK)
def build_emulations_task(run_id: str):
    """After training: author, verify and stage emulations for the document's new threats."""
    from app.emulation.pipeline import build_for_run

    return _run_emulation(build_for_run, run_id)


@celery_app.task(name="app.workers.tasks.verify_emulation_task", **_EMULATION_TASK)
def verify_emulation_task(run_id: str, threat_id: str, surface: str, code: str, user: str,
                          rate: float = None, change_note: str = "", base_id: str = None):
    """An administrator's edited code: verified in the sandbox, then waits for approval."""
    from app.emulation.pipeline import edit_for_run

    return _run_emulation(edit_for_run, run_id, threat_id, surface, code, user, rate, change_note, base_id)


@celery_app.task(name="app.workers.tasks.rewrite_emulation_task", **_EMULATION_TASK)
def rewrite_emulation_task(run_id: str, emulation_id: str, instruction: str, user: str):
    """AI rewrite of an emulation from an administrator's short instruction."""
    from app.emulation.pipeline import rewrite_for_run

    return _run_emulation(rewrite_for_run, run_id, emulation_id, instruction, user)


@celery_app.task(name="app.workers.tasks.rebuild_threat_task", **_EMULATION_TASK)
def rebuild_threat_task(run_id: str, threat_id: str):
    """Write fresh emulations for one threat."""
    from app.emulation.pipeline import rebuild_for_run

    return _run_emulation(rebuild_for_run, run_id, threat_id)


@celery_app.task(name="app.workers.tasks.sync_attack_reports_task")
def sync_attack_reports_task():
    """Every few seconds: write or refresh the attack report of every changed incident (no LLM, no email)."""
    from app.core.database import AsyncSessionLocal
    from app.reports.auto import sync_incident_reports

    async def _run():
        return {"reports": await sync_incident_reports(AsyncSessionLocal)}

    return _run_loop(_run)


@celery_app.task(name="app.workers.tasks.dispatch_email_alerts_task")
def dispatch_email_alerts_task():
    """Apply the notification rules and email what is due. Routed to the `notifications` queue, served by
    its own worker, so a slow or unreachable mail server never delays training, simulation or reports."""
    from app.core.database import AsyncSessionLocal
    from app.notifications.service import send_pending_alerts

    async def _run():
        return await send_pending_alerts(AsyncSessionLocal)

    return _run_loop(_run)


@celery_app.task(name="app.workers.tasks.incident_followups_task")
def incident_followups_task():
    """Kept for messages queued before the split: reports only (email has its own queue now)."""
    return sync_attack_reports_task()
