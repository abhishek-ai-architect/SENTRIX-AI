from typing import Optional
from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.core.database import get_db
from app.core.exceptions import NotFoundException
from app.events.schemas import (
    PaginatedEventsResponse,
    SecurityEventCreate,
    SecurityEventResponse,
    SimulationScenarioRequest,
    SimulatorStatusResponse
)
from app.events.service import EventService
from app.events.simulator import AttackSimulator
from app.models.event import SecurityEvent
from app.models.user import User

router = APIRouter(tags=["Security Events & Simulator"])


@router.get("/events", response_model=PaginatedEventsResponse)
async def get_events(
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=5, le=100),
    severity: Optional[str] = Query(None),
    event_type: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Retrieve paginated security events with server-side filtering."""
    items, total, total_pages = await EventService.list_events(
        db=db,
        page=page,
        page_size=page_size,
        severity=severity,
        event_type=event_type,
        search=search
    )
    return PaginatedEventsResponse(
        items=[SecurityEventResponse.model_validate(e) for e in items],
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages
    )


@router.get("/events/{event_id}", response_model=SecurityEventResponse)
async def get_event_detail(
    event_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Inspect full technical payload of a single security event."""
    event = await db.get(SecurityEvent, event_id)
    if not event:
        raise NotFoundException(f"Security event {event_id} not found")
    return SecurityEventResponse.model_validate(event)


@router.post("/events", response_model=SecurityEventResponse, status_code=status.HTTP_201_CREATED)
async def ingest_event(
    event_in: SecurityEventCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Ingest a security event, trigger detection correlation, and fan out to WebSockets."""
    event, _ = await EventService.ingest_event(db, event_in)
    return SecurityEventResponse.model_validate(event)


# Simulator endpoints
@router.get("/simulator/status", response_model=SimulatorStatusResponse)
async def get_simulator_status(
    current_user: User = Depends(get_current_user)
):
    """Query live attack scenario simulator status."""
    return AttackSimulator.get_status()


@router.post("/simulator/trigger-burst", response_model=dict)
async def trigger_attack_burst(
    payload: SimulationScenarioRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Trigger an immediate burst of simulated cybersecurity attack events."""
    events_data = AttackSimulator.generate_burst(payload.scenario, count=payload.burst_count)
    created_events = []
    created_incidents = []

    for item in events_data:
        event, incident = await EventService.ingest_event(db, item)
        created_events.append(event.id)
        if incident and incident.id not in created_incidents:
            created_incidents.append(incident.id)

    return {
        "status": "success",
        "scenario": payload.scenario,
        "events_injected": len(created_events),
        "incidents_affected": created_incidents
    }


@router.post("/simulator/toggle", response_model=SimulatorStatusResponse)
async def toggle_simulator(
    enable: bool = Query(...),
    scenario: Optional[str] = Query(None),
    rate_per_minute: Optional[int] = Query(None),
    current_user: User = Depends(get_current_user)
):
    """Toggle automated background attack simulator."""
    AttackSimulator.set_running(enable, scenario=scenario, rate=rate_per_minute)
    return AttackSimulator.get_status()

