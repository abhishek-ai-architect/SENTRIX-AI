from typing import List, Optional
from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.core.database import get_db
from app.events.schemas import SecurityEventResponse
from app.incidents.schemas import (
    DashboardMetricsResponse,
    IncidentApprovalRequest,
    IncidentVerdictRequest,
    IncidentResponse,
    IncidentUpdateStatusRequest,
    PaginatedIncidentsResponse
)
from app.incidents.service import IncidentService
from app.models.user import User

router = APIRouter(tags=["Incident Management & Dashboard"])


@router.delete("/incidents", response_model=dict)
async def delete_all_incidents(
    confirm: str = Query(..., description="Must be DELETE ALL"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Administrator only: delete every incident, its event links and its agent runs (events are kept)."""
    from app.core.purge import check_wipe_allowed, delete_all_incidents

    check_wipe_allowed(current_user, confirm)
    return await delete_all_incidents(db, current_user)


@router.get("/dashboard/metrics", response_model=DashboardMetricsResponse)
async def get_dashboard_metrics(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Real-time aggregated SOC metrics for the main overview dashboard."""
    metrics = await IncidentService.get_dashboard_metrics(db)
    return DashboardMetricsResponse(**metrics)


@router.get("/incidents", response_model=PaginatedIncidentsResponse)
async def list_incidents(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=5, le=100),
    severity: Optional[str] = Query(None),
    status: Optional[str] = Query(None),
    attack_category: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Paginated incidents with server-side filters and full-text search."""
    items, total, total_pages = await IncidentService.list_incidents(
        db=db,
        page=page,
        page_size=page_size,
        severity=severity,
        status=status,
        attack_category=attack_category,
        search=search
    )
    return PaginatedIncidentsResponse(
        items=[IncidentResponse.model_validate(inc) for inc in items],
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages
    )


@router.get("/incidents/{incident_id}", response_model=IncidentResponse)
async def get_incident_detail(
    incident_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Retrieve full incident dossier including hypotheses and response recommendations."""
    incident = await IncidentService.get_incident(db, incident_id)
    return IncidentResponse.model_validate(incident)


@router.get("/incidents/{incident_id}/events", response_model=List[SecurityEventResponse])
async def get_incident_correlated_events(
    incident_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Retrieve all raw security events correlated to this incident."""
    events = await IncidentService.get_incident_events(db, incident_id)
    return [SecurityEventResponse.model_validate(e) for e in events]


@router.patch("/incidents/{incident_id}/status", response_model=IncidentResponse)
async def update_incident_status(
    incident_id: str,
    payload: IncidentUpdateStatusRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Transition incident status (e.g., NEW -> INVESTIGATING -> RESOLVED)."""
    incident = await IncidentService.update_status(
        db=db,
        incident_id=incident_id,
        new_status=payload.status,
        notes=payload.notes
    )
    return IncidentResponse.model_validate(incident)


@router.post("/incidents/{incident_id}/verdict")
async def record_incident_verdict(
    incident_id: str,
    payload: IncidentVerdictRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Analyst verdict (true / false positive). Updates the learned patterns that raised the incident."""
    incident, changes = await IncidentService.record_verdict(
        db, incident_id, payload.verdict, current_user, payload.notes)
    return {"incident": IncidentResponse.model_validate(incident), "pattern_updates": changes}


@router.post("/incidents/{incident_id}/approve-response", response_model=IncidentResponse)
async def approve_response_recommendation(
    incident_id: str,
    payload: IncidentApprovalRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Human-in-the-Loop authorization gate to approve or reject proposed mitigations."""
    incident = await IncidentService.approve_response_plan(
        db=db,
        incident_id=incident_id,
        analyst=current_user,
        approved=payload.approved,
        comments=payload.analyst_comments
    )
    return IncidentResponse.model_validate(incident)

