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


async def latest_ai_report(db: AsyncSession, incident_id: Optional[str]) -> Optional[dict]:
    """The report of the incident's latest live AI investigation, if one was run."""
    if not incident_id:
        return None
    from sqlalchemy import select
    from app.models.agent_run import AgentRun

    runs = (await db.execute(
        select(AgentRun).where(AgentRun.incident_id == incident_id, AgentRun.status == "COMPLETED")
        .order_by(AgentRun.created_at.desc()).limit(10)
    )).scalars().all()
    for run in runs:
        report = (run.output_state or {}).get("report")
        if isinstance(report, dict):
            return report
    return None


@router.get("/reports/{report_id}/export")
async def export_report(
    report_id: str,
    format: str = Query("pdf", pattern="^(pdf|xlsx)$"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Download the report as a designed PDF or Excel workbook (with the AI investigation, when there is one)."""
    import asyncio
    from fastapi.responses import Response
    from app.reports.export import to_pdf, to_xlsx

    report = await ReportService.get_report(db, report_id)
    ai = await latest_ai_report(db, report.incident_id)
    render = to_pdf if format == "pdf" else to_xlsx
    body = await asyncio.to_thread(render, report, ai)
    media = "application/pdf" if format == "pdf" else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    safe = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in report.id)
    return Response(body, media_type=media,
                    headers={"Content-Disposition": f'attachment; filename="SENTRIX-{safe}.{format}"', "Cache-Control": "no-store"})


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
