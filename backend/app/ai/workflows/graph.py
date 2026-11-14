import logging
from typing import Any, Dict
from app.ai.workflows.investigation_agent import investigation_agent_node
from app.ai.workflows.response_agent import response_recommendation_agent_node
from app.ai.workflows.state import InvestigationState
from app.ai.workflows.triage_agent import triage_agent_node

logger = logging.getLogger(__name__)


def build_investigation_graph():
    """Build LangGraph StateGraph for multi-agent incident workflow."""
    try:
        from langgraph.graph import END, START, StateGraph

        workflow = StateGraph(InvestigationState)

        workflow.add_node("triage", triage_agent_node)
        workflow.add_node("investigate", investigation_agent_node)
        workflow.add_node("recommend_response", response_recommendation_agent_node)

        workflow.add_edge(START, "triage")
        workflow.add_edge("triage", "investigate")
        workflow.add_edge("investigate", "recommend_response")
        workflow.add_edge("recommend_response", END)

        return workflow.compile()
    except Exception as e:
        logger.warning(f"LangGraph compilation note: using fallback pipeline executor: {e}")
        return None


# Compiled global graph
compiled_investigation_graph = build_investigation_graph()


async def run_investigation_workflow(initial_state: InvestigationState) -> InvestigationState:
    """Execute complete multi-agent workflow via LangGraph or sequential pipeline."""
    if compiled_investigation_graph:
        try:
            result = await compiled_investigation_graph.ainvoke(initial_state)
            return result
        except Exception as e:
            logger.warning(f"LangGraph execution exception, using direct node execution: {e}")

    # Direct sequential execution of nodes
    state = await triage_agent_node(initial_state)
    state = await investigation_agent_node(state)
    state = await response_recommendation_agent_node(state)
    return state

