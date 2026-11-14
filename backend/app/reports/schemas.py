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



class GenerateReportRequest(BaseModel):
    incident_id: str
    report_type: str = Field("INCIDENT_SUMMARY", description="INCIDENT_SUMMARY, EXECUTIVE_BRIEF, THREAT_ANALYSIS")
    custom_title: Optional[str] = None

