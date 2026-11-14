from datetime import datetime
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, ConfigDict, Field


class SecurityEventCreate(BaseModel):
    event_type: str = Field(..., max_length=64)
    source_ip: str = Field(..., max_length=45)
    destination_ip: str = Field(..., max_length=45)
    protocol: str = Field("TCP", max_length=16)
    port: Optional[int] = Field(None, ge=1, le=65535)
    severity: str = Field("INFO", max_length=16)  # CRITICAL, HIGH, MEDIUM, LOW, INFO
    mitre_technique_id: Optional[str] = Field(None, max_length=32)
    signature_name: str = Field(..., max_length=128)
    payload_json: Dict[str, Any] = Field(default_factory=dict)
    is_simulated: bool = True


class SecurityEventResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    timestamp: datetime
    event_type: str
    source_ip: str
    destination_ip: str
    protocol: str
    port: Optional[int]
    severity: str
    mitre_technique_id: Optional[str]
    signature_name: str
    payload_json: Dict[str, Any]
    is_simulated: bool
    created_at: datetime



class PaginatedEventsResponse(BaseModel):
    items: List[SecurityEventResponse]
    total: int
    page: int
    page_size: int
    total_pages: int


class SimulationScenarioRequest(BaseModel):
    scenario: str = Field(..., description="Scenario type: BRUTE_FORCE, PORT_SCAN, RANSOMWARE, SQLI, EXFILTRATION")
    intensity: str = Field("medium", description="low, medium, high")
    burst_count: int = Field(5, ge=1, le=100)


class SimulatorStatusResponse(BaseModel):
    is_running: bool
    active_scenario: Optional[str]
    rate_per_minute: int
    total_events_generated: int
    last_burst_timestamp: Optional[datetime]

