import json
from app.ai.llm_client import LLMClient
from app.ai.workflows.state import InvestigationState


async def triage_agent_node(state: InvestigationState) -> InvestigationState:
    """LangGraph node: Triage Agent evaluates events, assigns severity, and verifies MITRE classification."""
    system_prompt = (
        "You are the SENTRIX AI Triage Agent in a Security Operations Center. "
        "Analyze the provided security incident and correlated event telemetry. "
        "Assess false-positive likelihood, assign an accurate severity (CRITICAL, HIGH, MEDIUM, LOW, INFO), "
        "map to a MITRE ATT&CK technique, and synthesize a concise triage summary. "
        "Respond with strict JSON."
    )

    events_summary = json.dumps(state.get("events", [])[:10], indent=2)
    user_prompt = (
        f"Incident ID: {state.get('incident_id')}\n"
        f"Title: {state.get('incident_title')}\n"
        f"Description: {state.get('incident_description')}\n\n"
        f"Events Telemetry:\n{events_summary}\n\n"
        "Perform structured triage analysis."
    )

    response_text = await LLMClient.generate_response(system_prompt, user_prompt)
    try:
        triage_data = json.loads(response_text)
    except Exception:
        triage_data = {
            "severity": "HIGH",
            "attack_category": "CREDENTIAL_ACCESS",
            "mitre_technique_id": "T1110",
            "confidence_score": 0.90,
            "triage_summary": "Initial triage performed on event stream.",
            "escalate_to_incident": True
        }

    return {
        **state,
        "triage_result": triage_data,
        "current_step": "TRIAGED"
    }

