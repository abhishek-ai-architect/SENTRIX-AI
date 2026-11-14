from datetime import datetime
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, ConfigDict, Field


class AgentRunResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    incident_id: Optional[str]
    agent_type: str
    status: str
    model_used: str
    input_state: Dict[str, Any]
    output_state: Optional[Dict[str, Any]]
    tool_calls: Optional[Any]
    error_message: Optional[str]
    execution_time_ms: Optional[int]
    created_at: datetime
    completed_at: Optional[datetime]



class PaginatedAgentRunsResponse(BaseModel):
    items: List[AgentRunResponse]
    total: int
    page: int
    page_size: int
    total_pages: int


class TriggerInvestigationRequest(BaseModel):
    incident_id: str
    model_override: Optional[str] = None

