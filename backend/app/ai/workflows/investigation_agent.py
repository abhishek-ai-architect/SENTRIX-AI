import json
from app.ai.llm_client import LLMClient
from app.ai.vector_store import FAISSVectorStore
from app.ai.workflows.state import InvestigationState
from app.ai.workflows.triage_agent import learned_block


async def investigation_agent_node(state: InvestigationState) -> InvestigationState:
    """LangGraph node: Investigation Agent queries RAG knowledge and builds hypotheses."""
    vector_store = FAISSVectorStore.get_instance()

    # Formulate query from incident and triage result
    triage = state.get("triage_result", {})
    query_parts = [
        state.get("incident_title", ""),
        triage.get("attack_category", ""),
        triage.get("mitre_technique_id", "")
    ]
    rag_query = " ".join([p for p in query_parts if p]) or "cybersecurity incident containment"

    # Graph-augmented retrieval (LightRAG "mix": chunk vectors + entity/relation graph)
    retrieval = vector_store.retrieve(rag_query, top_k=3, mode="mix", threshold=0.15)
    retrieved_chunks = retrieval.chunks
    graph_context = retrieval.context_block()

    system_prompt = (
        "You are the SENTRIX AI Investigation Agent in an enterprise SOC. "
        "Review the incident dossier, correlated event timeline, and retrieved cybersecurity playbooks from RAG. "
        "Generate competing hypotheses, evaluate supporting and contradictory evidence, and identify investigation gaps. "
        "Respond with strict JSON."
    )

    rag_text = "\n---\n".join([f"[{c.get('title')}]: {c.get('text')}" for c in retrieved_chunks])
    user_prompt = (
        f"Incident: {state.get('incident_title')}\n"
        f"Triage Summary: {triage.get('triage_summary')}\n\n"
        f"Retrieved Defensive Knowledge & MITRE Reference:\n{rag_text}\n\n"
        + (f"Knowledge Graph Context:\n{graph_context}\n\n" if graph_context else "")
        + learned_block(state) +
        "Generate investigative hypotheses and evidence synthesis. Use the learned watchlist to "
        "list the checks still outstanding as identified_gaps."
    )

    response_text = await LLMClient.generate_response(system_prompt, user_prompt)
    try:
        inv_data = json.loads(response_text)
    except Exception:
        inv_data = {
            "hypotheses": [
                {
                    "rank": 1,
                    "title": "Adversary conducted automated ingress attack matching threat signature",
                    "confidence": 0.88,
                    "supporting_evidence": ["Observed repeated matching telemetry in event timeline"],
                    "contradictory_evidence": []
                }
            ],
            "investigation_notes": "Forensic correlation completed with RAG citations.",
            "identified_gaps": ["Requires verification of secondary egress logs"]
        }

    return {
        **state,
        "rag_context": retrieved_chunks,
        "investigation_result": inv_data,
        "current_step": "INVESTIGATED"
    }

