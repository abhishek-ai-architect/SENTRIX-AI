from datetime import datetime
from typing import Any, Dict, List, Optional
import uuid
from pydantic import BaseModel, ConfigDict, Field


class ReportResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    title: str
    report_type: str
    incident_id: Optional[str]
    markdown_content: str
    metadata_json: Optional[Dict[str, Any]]
    created_by_id: Optional[uuid.UUID]
    created_at: datetime
    source: str = "MANUAL"
    severity: Optional[str] = None
    status: Optional[str] = None
    threat_key: Optional[str] = None
    threat_name: Optional[str] = None
    source_ips: Optional[List[str]] = None
    event_count: int = 0
    first_seen: Optional[datetime] = None
    last_seen: Optional[datetime] = None
    updated_at: Optional[datetime] = None
    data_json: Optional[Dict[str, Any]] = None


class ReportListItem(BaseModel):
    """A row of the reports table (no markdown or log data)."""
    model_config = ConfigDict(from_attributes=True)

    id: str
    title: str
    report_type: str
    incident_id: Optional[str]
    source: str = "MANUAL"
    severity: Optional[str] = None
    status: Optional[str] = None
    threat_key: Optional[str] = None
    threat_name: Optional[str] = None
    source_ips: Optional[List[str]] = None
    event_count: int = 0
    first_seen: Optional[datetime] = None
    last_seen: Optional[datetime] = None
    created_at: datetime
    updated_at: Optional[datetime] = None
    summary: Optional[str] = None
    status_codes: Optional[Dict[str, int]] = None


class ReportPage(BaseModel):
    items: List[ReportListItem]
    total: int
    page: int
    page_size: int
    pages: int



class GenerateReportRequest(BaseModel):
    incident_id: str
    report_type: str = Field("INCIDENT_SUMMARY", description="INCIDENT_SUMMARY, EXECUTIVE_BRIEF, THREAT_ANALYSIS")
    custom_title: Optional[str] = None

