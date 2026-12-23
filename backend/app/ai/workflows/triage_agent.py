import json
from app.ai.llm_client import LLMClient
from app.ai.workflows.normalize import TRIAGE_SCHEMA, facts_block, normalize_triage
from app.ai.workflows.state import InvestigationState


def learned_block(state: InvestigationState) -> str:
    """Prompt section: learned detections that fired (with their track record) and the watchlist."""
    fired = state.get("learned_detections") or []
    watch = state.get("watchlist") or []
    lines = []
    if fired:
        lines.append("Learned detections that fired (pattern, technique, confidence from analyst verdicts):")
        lines += [f"- {d.get('name')} [{d.get('kind')}, {d.get('mitre_technique') or 'n/a'}] "
                  f"confidence {d.get('confidence')} on {d.get('events', 1)} event(s)" for d in fired[:10]]
    if watch:
        lines.append("Learned watchlist for this technique (what a senior analyst checks next):")
        lines += [f"- {w['text']}" for w in watch[:8]]
    return ("\n".join(lines) + "\n\n") if lines else ""


async def triage_agent_node(state: InvestigationState) -> InvestigationState:
    """LangGraph node: Triage Agent evaluates events, assigns severity, and verifies MITRE classification."""
    system_prompt = (
        "You are the SENTRIX AI Triage Agent in a Security Operations Center. "
        "Analyze the provided security incident and correlated event telemetry. "
        "Assess false-positive likelihood, assign an accurate severity (CRITICAL, HIGH, MEDIUM, LOW, INFO), "
        "map to a MITRE ATT&CK technique, and synthesize a concise triage summary. "
        "Respond with strict JSON. " + TRIAGE_SCHEMA
    )

    events_summary = json.dumps(state.get("events", [])[:10], indent=2, default=str)
    user_prompt = (
        f"Incident ID: {state.get('incident_id')}\n"
        f"Title: {state.get('incident_title')}\n"
        f"Description: {state.get('incident_description')}\n\n"
        + facts_block(state) +
        f"Events Telemetry:\n{events_summary}\n\n"
        + learned_block(state) +
        "Perform structured triage analysis."
    )

    response_text = await LLMClient.generate_response(system_prompt, user_prompt)
    try:
        raw = json.loads(response_text)
    except Exception:
        raw = {}
    triage_data = normalize_triage(raw, state)

    return {
        **state,
        "triage_result": triage_data,
        "current_step": "TRIAGED"
    }

