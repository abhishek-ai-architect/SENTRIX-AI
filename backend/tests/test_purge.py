"""Administrator "Delete all" for events, incidents and agent runs.

The database test runs only when TEST_DATABASE_URL points at a disposable Postgres database
(it deletes every event, incident and agent run in it).
"""
import os
import uuid
from types import SimpleNamespace

import pytest

from app.core.exceptions import ForbiddenException, ValidationException
from app.core.purge import check_wipe_allowed

ADMIN = SimpleNamespace(id=uuid.uuid4(), role="admin")


def test_only_admins_with_the_exact_phrase_may_wipe():
    check_wipe_allowed(ADMIN, "DELETE ALL")
    with pytest.raises(ForbiddenException):
        check_wipe_allowed(SimpleNamespace(id=uuid.uuid4(), role="analyst"), "DELETE ALL")
    for phrase in ("", "delete all", "DELETE"):
        with pytest.raises(ValidationException):
            check_wipe_allowed(ADMIN, phrase)


def test_wipe_endpoints_are_registered():
    from app.main import app

    paths = app.openapi()["paths"]
    for path in ("/api/v1/events", "/api/v1/incidents", "/api/v1/agents/runs"):
        params = {p["name"]: p for p in paths[path]["delete"]["parameters"]}
        assert params["confirm"]["required"]


DB_URL = os.environ.get("TEST_DATABASE_URL")


@pytest.mark.skipif(not DB_URL, reason="TEST_DATABASE_URL not set (needs a disposable Postgres database)")
@pytest.mark.asyncio
async def test_wipes_delete_rows_from_the_database():
    from sqlalchemy import func, select
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    from app.core.purge import delete_all_agent_runs, delete_all_events, delete_all_incidents
    from app.models.agent_run import AgentRun
    from app.models.audit import AuditLog
    from app.models.event import SecurityEvent
    from app.models.incident import Incident, IncidentEvent
    from app.models.report import Report

    engine = create_async_engine(DB_URL, poolclass=NullPool)
    factory = async_sessionmaker(bind=engine, expire_on_commit=False)
    tag = uuid.uuid4().hex[:6]

    async def count(model, *where):
        async with factory() as s:
            return (await s.execute(select(func.count()).select_from(model).where(*where))).scalar_one()

    async def seed():
        async with factory() as s:
            inc = Incident(id=f"INC-T-{uuid.uuid4().hex[:8]}", title="t", description="t", severity="HIGH",
                           status="NEW", attack_category="CREDENTIAL_ACCESS", event_count=2)
            evs = [SecurityEvent(event_type="AUTH_FAILURE", source_ip="203.0.113.9", destination_ip="10.0.0.1",
                                 protocol="SSH", severity="HIGH", signature_name=f"test-{tag}") for _ in range(2)]
            s.add(inc)
            s.add_all(evs)
            await s.flush()
            s.add_all([IncidentEvent(incident_id=inc.id, event_id=e.id) for e in evs])
            s.add_all([AgentRun(incident_id=inc.id, agent_type="TRIAGE", status="COMPLETED", model_used="t", input_state={}),
                       AgentRun(incident_id=None, agent_type="TRIAGE", status="FAILED", model_used="t", input_state={})])
            report = Report(title=f"r-{tag}", report_type="INCIDENT_SUMMARY", incident_id=inc.id, markdown_content="keep me")
            s.add(report)
            await s.commit()
            return inc.id, report.id

    try:
        # Events: every event and its incident links go; incidents stay.
        inc_id, _ = await seed()
        async with factory() as s:
            counts = await delete_all_events(s, ADMIN)
        assert counts["events"] >= 2 and counts["incident_links"] >= 2
        assert await count(SecurityEvent) == 0 and await count(IncidentEvent) == 0
        assert await count(Incident, Incident.id == inc_id) == 1

        # Incidents: incidents, links and their agent runs go; events, unlinked runs and report text stay.
        inc_id, report_id = await seed()
        async with factory() as s:
            counts = await delete_all_incidents(s, ADMIN)
        assert counts["incidents"] >= 2 and counts["agent_runs"] >= 1 and counts["reports_unlinked"] >= 1
        assert await count(Incident) == 0 and await count(IncidentEvent) == 0
        assert await count(AgentRun, AgentRun.incident_id.is_not(None)) == 0
        assert await count(AgentRun, AgentRun.incident_id.is_(None)) >= 1
        assert await count(SecurityEvent) == 2
        async with factory() as s:
            report = await s.get(Report, report_id)
            assert report.incident_id is None and report.markdown_content == "keep me"

        # Agent runs: all of them.
        async with factory() as s:
            counts = await delete_all_agent_runs(s, ADMIN)
        assert counts["agent_runs"] >= 1 and await count(AgentRun) == 0

        for action in ("SECURITY_EVENTS_DELETED_ALL", "INCIDENTS_DELETED_ALL", "AGENT_RUNS_DELETED_ALL"):
            assert await count(AuditLog, AuditLog.action == action) >= 1
    finally:
        async with factory() as s:
            await delete_all_events(s, ADMIN)
            await s.execute(Report.__table__.delete().where(Report.title == f"r-{tag}"))
            await s.commit()
        await engine.dispose()
