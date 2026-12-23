from datetime import datetime, timezone
import math
import time
from typing import Any, Dict, List, Optional, Tuple
import uuid
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.llm_client import LLMClient
from app.ai.workflows.graph import run_investigation_workflow
from app.ai.workflows.state import InvestigationState
from app.core.config import settings
from app.core.exceptions import NotFoundException
from app.incidents.service import IncidentService
from app.models.agent_run import AgentRun
from app.models.incident import Incident
from app.realtime.publisher import RealtimePublisher


async def _learned_context(incident, events) -> dict:
    """Learned patterns that fired on the incident's events, and the watchlist for its technique."""
    from app.learning.matcher import matcher

    fired = {}
    for e in events:
        for det in (e.payload_json or {}).get("learned_detections") or []:
            if isinstance(det, dict) and det.get("pattern_id"):
                row = fired.setdefault(det["pattern_id"], {**det, "events": 0})
                row["events"] += 1
    try:
        await matcher.refresh_if_stale()
        watch = matcher.watchlist(incident.mitre_technique, incident.attack_category)
    except Exception:
        watch = []
    return {"learned_detections": list(fired.values())[:12], "watchlist": watch}


class AgentService:
    @staticmethod
    async def prepare_investigation(db: AsyncSession, incident_id: str):
        """Load the incident and its events, mark it INVESTIGATING, open an AgentRun and build the
        initial LangGraph state. The model is always the one configured in Settings > AI Models."""
        incident = await IncidentService.get_incident(db, incident_id)
        events = await IncidentService.get_incident_events(db, incident_id)

        incident.status = "INVESTIGATING"
        incident.updated_at = datetime.now(timezone.utc)
        await db.commit()

        run_id = f"run_{uuid.uuid4().hex[:12]}"
        model = await LLMClient.active_model_label()
        initial_state: InvestigationState = {
            "incident_id": incident.id,
            "incident_title": incident.title,
            "incident_description": incident.description,
            "events": [
                {
                    "id": e.id,
                    "event_type": e.event_type,
                    "source_ip": e.source_ip,
                    "destination_ip": e.destination_ip,
                    "protocol": e.protocol,
                    "port": e.port,
                    "severity": e.severity,
                    "signature": e.signature_name,
                    "payload": e.payload_json
                }
                for e in events
            ],
            "rag_context": [],
            **(await _learned_context(incident, events)),
            "current_step": "STARTED",
            "model_used": model
        }
        agent_run = AgentRun(
            id=run_id,
            incident_id=incident.id,
            agent_type="LANGGRAPH_SOC_INVESTIGATION",
            status="RUNNING",
            model_used=model,
            input_state={"incident_id": incident.id, "event_count": len(events)},
            created_at=datetime.now(timezone.utc)
        )
        db.add(agent_run)
        await db.commit()
        await RealtimePublisher.publish(
            channel="agents",
            message_type="AGENT_EXECUTION_STARTED",
            data={"run_id": run_id, "incident_id": incident.id, "agent_type": agent_run.agent_type, "status": "RUNNING"}
        )
        return incident, events, agent_run, initial_state

    @staticmethod
    async def persist_investigation(db: AsyncSession, agent_run: AgentRun, incident: Incident, final_state: Dict[str, Any],
                                    start_time: float, extra_output: Optional[Dict[str, Any]] = None) -> None:
        """Store the agents' findings on the run and the incident, and broadcast them."""
        duration_ms = int((time.time() - start_time) * 1000)
        agent_run.status = "COMPLETED"
        agent_run.execution_time_ms = duration_ms
        agent_run.completed_at = datetime.now(timezone.utc)
        agent_run.output_state = {
            "triage": final_state.get("triage_result"),
            "hypotheses_count": len((final_state.get("investigation_result") or {}).get("hypotheses", [])),
            "citations_count": len(final_state.get("rag_context", [])),
            "response_steps": len((final_state.get("response_plan") or {}).get("containment_steps", [])),
            **(extra_output or {}),
        }
        agent_run.tool_calls = [
            {"tool": "query_vector_store", "citations": [c.get("title") for c in final_state.get("rag_context", [])]},
            {"tool": "evaluate_mitre_mapping", "technique": (final_state.get("triage_result") or {}).get("mitre_technique_id")}
        ]
        triage_res = final_state.get("triage_result")
        if triage_res:
            incident.triage_summary = triage_res.get("triage_summary", incident.triage_summary)
            if triage_res.get("mitre_technique_id"):
                incident.mitre_technique = triage_res.get("mitre_technique_id")
        inv_res = final_state.get("investigation_result")
        if inv_res:
            incident.hypotheses_json = inv_res.get("hypotheses")
            incident.investigation_notes = inv_res.get("investigation_notes")
        resp_plan = final_state.get("response_plan")
        if resp_plan:
            incident.response_recommendations = resp_plan
        incident.updated_at = datetime.now(timezone.utc)
        await db.commit()
        await db.refresh(agent_run)
        await db.refresh(incident)
        await RealtimePublisher.publish(
            channel="agents",
            message_type="AGENT_EXECUTION_COMPLETED",
            data={"run_id": agent_run.id, "incident_id": incident.id, "status": "COMPLETED", "duration_ms": duration_ms}
        )
        await RealtimePublisher.publish(
            channel="incidents",
            message_type="INCIDENT_UPDATED",
            data={"id": incident.id, "title": incident.title, "severity": incident.severity, "status": incident.status,
                  "event_count": incident.event_count, "updated_at": incident.updated_at.isoformat()}
        )

    @staticmethod
    async def fail_investigation(db: AsyncSession, agent_run: AgentRun, incident_id: str, start_time: float, error: Exception) -> None:
        agent_run.status = "FAILED"
        agent_run.error_message = str(error)
        agent_run.execution_time_ms = int((time.time() - start_time) * 1000)
        agent_run.completed_at = datetime.now(timezone.utc)
        await db.commit()
        await RealtimePublisher.publish(
            channel="agents",
            message_type="AGENT_EXECUTION_FAILED",
            data={"run_id": agent_run.id, "incident_id": incident_id, "error": str(error)}
        )

    @staticmethod
    async def run_incident_investigation(
        db: AsyncSession,
        incident_id: str,
        model_override: Optional[str] = None
    ) -> Tuple[AgentRun, Incident]:
        """Execute full LangGraph multi-agent investigation workflow against an incident.
        ``model_override`` is accepted for API compatibility and ignored: agents always use the model
        configured in Settings > AI Models, and the run is labelled with it."""
        start_time = time.time()
        incident, _events, agent_run, initial_state = await AgentService.prepare_investigation(db, incident_id)
        try:
            final_state = await run_investigation_workflow(initial_state)
            await AgentService.persist_investigation(db, agent_run, incident, final_state, start_time)
            return agent_run, incident
        except Exception as e:
            await AgentService.fail_investigation(db, agent_run, incident.id, start_time, e)
            raise

    @staticmethod
    async def list_runs(
        db: AsyncSession,
        page: int = 1,
        page_size: int = 20,
        status: Optional[str] = None
    ) -> Tuple[List[AgentRun], int, int]:
        query = select(AgentRun)
        count_query = select(func.count(AgentRun.id))

        if status:
            query = query.where(AgentRun.status == status.upper())
            count_query = count_query.where(AgentRun.status == status.upper())

        total_res = await db.execute(count_query)
        total = total_res.scalar_one() or 0
        total_pages = math.ceil(total / page_size) if total > 0 else 1

        offset = (page - 1) * page_size
        query = query.order_by(AgentRun.created_at.desc()).offset(offset).limit(page_size)

        result = await db.execute(query)
        items = list(result.scalars().all())

        return items, total, total_pages

