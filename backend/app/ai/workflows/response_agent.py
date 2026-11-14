import json
from app.ai.llm_client import LLMClient
from app.ai.workflows.state import InvestigationState


async def response_recommendation_agent_node(state: InvestigationState) -> InvestigationState:
    """LangGraph node: Response Recommendation Agent formulates containment and recovery plans."""
    system_prompt = (
        "You are the SENTRIX AI Response Recommendation Agent. "
        "Based on verified investigative findings and NIST SP 800-61r2 guidance, "
        "formulate actionable containment, eradication, and recovery recommendations. "
        "IMPORTANT: Every action must be marked with requires_human_approval=true. "
        "Do not assume automated remediation without human analyst sign-off. "
        "Respond with strict JSON."
    )

    inv = state.get("investigation_result", {})
    hypotheses_summary = json.dumps(inv.get("hypotheses", []), indent=2)

    user_prompt = (
        f"Incident: {state.get('incident_title')}\n"
        f"Primary Hypotheses:\n{hypotheses_summary}\n\n"
        "Generate structured containment, eradication, and recovery recommendations."
    )

    response_text = await LLMClient.generate_response(system_prompt, user_prompt)
    try:
        response_plan = json.loads(response_text)
    except Exception:
        response_plan = {
            "containment_steps": [
                {
                    "step": 1,
                    "action": "SIMULATED_NETWORK_QUARANTINE",
                    "target": "Ingress Security Group",
                    "description": "Quarantine source IP at perimeter edge router.",
                    "risk_level": "LOW",
                    "requires_human_approval": True
                }
            ],
            "eradication_steps": [
                {
                    "step": 2,
                    "action": "REVOKE_SESSION",
                    "target": "Target Account",
                    "description": "Invalidate active session tokens.",
                    "risk_level": "LOW",
                    "requires_human_approval": True
                }
            ],
            "recovery_steps": [
                {
                    "step": 3,
                    "action": "MONITOR_METRICS",
                    "target": "Host Cluster",
                    "description": "Continuous telemetry monitoring for 48 hours post-incident.",
                    "risk_level": "LOW",
                    "requires_human_approval": True
                }
            ],
            "overall_impact_assessment": "Low risk; containment isolates suspect traffic."
        }

    return {
        **state,
        "response_plan": response_plan,
        "current_step": "RECOMMENDATIONS_READY"
    }

