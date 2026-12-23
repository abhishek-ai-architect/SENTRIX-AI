import json
import logging
from typing import Optional
from fastapi import APIRouter, Depends, Query, status
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.schemas import AgentRunResponse, PaginatedAgentRunsResponse, TriggerInvestigationRequest
from app.agents.service import AgentService
from app.auth.dependencies import get_current_user
from app.core.database import AsyncSessionLocal, get_db
from app.core.exceptions import NotFoundException
from app.models.agent_run import AgentRun
from app.models.user import User

router = APIRouter(tags=["Agent Workflows & LangGraph"])
logger = logging.getLogger(__name__)


@router.delete("/agents/runs", response_model=dict)
async def delete_all_agent_runs(
    confirm: str = Query(..., description="Must be DELETE ALL"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Administrator only: delete every agent run (incidents keep their summaries)."""
    from app.core.purge import check_wipe_allowed, delete_all_agent_runs

    check_wipe_allowed(current_user, confirm)
    return await delete_all_agent_runs(db, current_user)


@router.post("/agents/investigate", response_model=AgentRunResponse)
async def trigger_investigation(
    payload: TriggerInvestigationRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Trigger LangGraph multi-agent incident triage, hypothesis generation, and response recommendation."""
    run, _ = await AgentService.run_incident_investigation(
        db=db,
        incident_id=payload.incident_id,
        model_override=payload.model_override
    )
    return AgentRunResponse.model_validate(run)


@router.post("/agents/investigate/stream")
async def stream_investigation(
    payload: TriggerInvestigationRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Run the multi-agent investigation live, as NDJSON: start, step*, thought*, report, done (or error).
    Uses the model configured in Settings > AI Models (any model_override is ignored)."""
    from app.agents.live import investigate_stream
    from app.incidents.service import IncidentService

    await IncidentService.get_incident(db, payload.incident_id)  # 404 before the stream starts

    async def events():
        async with AsyncSessionLocal() as session:  # the stream outlives the request's session
            try:
                async for event in investigate_stream(session, payload.incident_id):
                    yield json.dumps(event, default=str) + "\n"
            except Exception as exc:
                logger.exception("Investigation stream failed")
                yield json.dumps({"type": "error", "message": f"The investigation could not start ({exc.__class__.__name__})"}) + "\n"

    return StreamingResponse(events(), media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.get("/agents/runs", response_model=PaginatedAgentRunsResponse)
async def list_agent_runs(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=5, le=100),
    status: Optional[str] = Query(None),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Query paginated LangGraph agent runs and tool executions."""
    items, total, total_pages = await AgentService.list_runs(
        db=db,
        page=page,
        page_size=page_size,
        status=status
    )
    return PaginatedAgentRunsResponse(
        items=[AgentRunResponse.model_validate(r) for r in items],
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages
    )


@router.get("/agents/runs/{run_id}", response_model=AgentRunResponse)
async def get_agent_run_detail(
    run_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Inspect full step telemetry and structured state for an individual agent execution."""
    run = await db.get(AgentRun, run_id)
    if not run:
        raise NotFoundException(f"Agent execution run {run_id} not found")
    return AgentRunResponse.model_validate(run)

