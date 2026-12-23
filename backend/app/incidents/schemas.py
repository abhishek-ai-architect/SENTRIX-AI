from datetime import datetime
from typing import Any, Dict, List, Optional
import uuid
from pydantic import BaseModel, ConfigDict, Field


class IncidentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    title: str
    description: str
    severity: str
    status: str
    attack_category: str
    mitre_technique: Optional[str]
    source_ip: Optional[str]
    destination_ip: Optional[str]
    event_count: int
    assigned_to_id: Optional[uuid.UUID]
    triage_summary: Optional[str]
    investigation_notes: Optional[str]
    hypotheses_json: Optional[List[Dict[str, Any]]]
    response_recommendations: Optional[Dict[str, Any]]
    human_approved: bool
    approved_by_id: Optional[uuid.UUID]
    analyst_verdict: Optional[str] = None
    created_at: datetime
    updated_at: datetime



class PaginatedIncidentsResponse(BaseModel):
    items: List[IncidentResponse]
    total: int
    page: int
    page_size: int
    total_pages: int


class IncidentUpdateStatusRequest(BaseModel):
    status: str = Field(..., description="NEW, TRIAGED, INVESTIGATING, CONTAINED, RESOLVED, CLOSED")
    notes: Optional[str] = None


class IncidentVerdictRequest(BaseModel):
    verdict: str = Field(..., description="TRUE_POSITIVE or FALSE_POSITIVE")
    notes: Optional[str] = None


class IncidentApprovalRequest(BaseModel):
    approved: bool
    analyst_comments: Optional[str] = None


class DashboardMetricsResponse(BaseModel):
    total_events: int
    active_incidents: int
    critical_incidents: int
    high_severity_incidents: int
    resolved_incidents: int
    attack_category_distribution: Dict[str, int]
    severity_distribution: Dict[str, int]
    status_distribution: Dict[str, int]
    recent_activity_timeline: List[Dict[str, Any]]
    # security events ingested per hour, last 24 h, oldest first
    event_timeline: List[Dict[str, Any]] = []

