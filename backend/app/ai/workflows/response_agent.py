import json
from app.ai.llm_client import LLMClient
from app.ai.workflows.normalize import RESPONSE_SCHEMA, facts_block, normalize_plan
from app.ai.workflows.state import InvestigationState


async def response_recommendation_agent_node(state: InvestigationState) -> InvestigationState:
    """LangGraph node: Response Recommendation Agent formulates containment and recovery plans."""
    system_prompt = (
        "You are the SENTRIX AI Response Recommendation Agent. "
        "Based on verified investigative findings and NIST SP 800-61r2 guidance, "
        "formulate actionable containment, eradication, and recovery recommendations. "
        "IMPORTANT: Every action must be marked with requires_human_approval=true. "
        "Do not assume automated remediation without human analyst sign-off. "
        "Respond with strict JSON. " + RESPONSE_SCHEMA
    )

    inv = state.get("investigation_result", {})
    hypotheses_summary = json.dumps(inv.get("hypotheses", []), indent=2)

    triage = state.get("triage_result") or {}
    user_prompt = (
        f"Incident: {state.get('incident_title')}\n"
        f"Severity: {triage.get('severity')} · MITRE {triage.get('mitre_technique_id')}\n"
        f"Triage Summary: {triage.get('triage_summary')}\n\n"
        + facts_block(state) +
        f"Primary Hypotheses:\n{hypotheses_summary}\n\n"
        f"Investigation gaps: {json.dumps(inv.get('identified_gaps', []))}\n\n"
        "Generate structured containment, eradication, and recovery recommendations."
    )

    response_text = await LLMClient.generate_response(system_prompt, user_prompt)
    try:
        raw = json.loads(response_text)
    except Exception:
        raw = {}
    response_plan = normalize_plan(raw, state)

    return {
        **state,
        "response_plan": response_plan,
        "current_step": "RECOMMENDATIONS_READY"
    }

