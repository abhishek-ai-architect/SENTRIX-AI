from typing import Any, Dict, List, Optional
from typing_extensions import TypedDict


class InvestigationState(TypedDict, total=False):
    incident_id: str
    incident_title: str
    incident_description: str
    events: List[Dict[str, Any]]
    triage_result: Optional[Dict[str, Any]]
    rag_context: List[Dict[str, Any]]
    # Learned detection knowledge: patterns that fired on the events + what to check next
    learned_detections: List[Dict[str, Any]]
    watchlist: List[Dict[str, Any]]
    investigation_result: Optional[Dict[str, Any]]
    response_plan: Optional[Dict[str, Any]]
    current_step: str
    error_message: Optional[str]
    model_used: str

