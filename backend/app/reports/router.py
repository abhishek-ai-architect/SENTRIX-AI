from typing import List
from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.reports.schemas import GenerateReportRequest, ReportResponse
from app.reports.service import ReportService

router = APIRouter(tags=["Incident Reports & Analytics"])


@router.get("/reports", response_model=List[ReportResponse])
async def list_reports(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """List generated incident and executive audit reports."""
    reports = await ReportService.list_reports(db)
    return [ReportResponse.model_validate(r) for r in reports]


@router.get("/reports/{report_id}", response_model=ReportResponse)
async def get_report_detail(
    report_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Retrieve full markdown content of a generated report."""
    report = await ReportService.get_report(db, report_id)
    return ReportResponse.model_validate(report)


@router.post("/reports/generate", response_model=ReportResponse)
async def generate_incident_report(
    payload: GenerateReportRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Generate and persist a professional markdown report from an active incident."""
    report = await ReportService.generate_incident_report(
        db=db,
        incident_id=payload.incident_id,
        user=current_user,
        report_type=payload.report_type,
        custom_title=payload.custom_title
    )
    return ReportResponse.model_validate(report)

