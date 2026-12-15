from datetime import datetime
from typing import List, Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.reports.schemas import GenerateReportRequest, ReportListItem, ReportPage, ReportResponse
from app.reports.service import ReportService

router = APIRouter(tags=["Incident Reports & Analytics"])


def _item(r) -> ReportListItem:
    item = ReportListItem.model_validate(r)
    data = r.data_json or {}
    item.summary = data.get("summary")
    item.status_codes = data.get("status_codes")
    return item


@router.get("/reports", response_model=ReportPage)
async def list_reports(
    date_from: Optional[datetime] = Query(None, alias="from", description="Attacks seen at or after (ISO 8601)"),
    date_to: Optional[datetime] = Query(None, alias="to", description="Attacks seen at or before (ISO 8601)"),
    q: Optional[str] = Query(None, max_length=200, description="Search title, incident, threat, IP and log text"),
    threat: Optional[str] = Query(None, max_length=255, description="Threat key"),
    severity: Optional[str] = Query(None, max_length=64, description="Comma-separated severities"),
    source: Optional[str] = Query(None, max_length=16, description="AUTO or MANUAL"),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Attack reports (one is written automatically for every incident) with filters and pagination."""
    rows, total = await ReportService.search_reports(db, date_from=date_from, date_to=date_to, q=q, threat=threat,
                                                     severity=severity, source=source, page=page, page_size=page_size)
    return ReportPage(items=[_item(r) for r in rows], total=total, page=page, page_size=page_size,
                      pages=max(1, -(-total // page_size)))


@router.get("/reports/threats")
async def list_report_threats(current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """Threats that have reports, for the threat filter."""
    return await ReportService.threat_facets(db)


@router.get("/reports/{report_id}", response_model=ReportResponse)
async def get_report_detail(
    report_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Full report: markdown plus the structured attack data."""
    report = await ReportService.get_report(db, report_id)
    return ReportResponse.model_validate(report)


@router.post("/reports/generate", response_model=ReportResponse)
async def generate_incident_report(
    payload: GenerateReportRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Write (or refresh) an incident's attack report now instead of waiting for the automatic one."""
    from app.incidents.service import IncidentService
    from app.reports.auto import upsert_incident_report

    incident = await IncidentService.get_incident(db, payload.incident_id)
    report = await upsert_incident_report(db, incident)
    await db.commit()
    await db.refresh(report)
    return ReportResponse.model_validate(report)
