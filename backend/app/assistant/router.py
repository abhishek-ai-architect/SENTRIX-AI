import json
import logging
from typing import List
import uuid
from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant.schemas import (
    ChatMessageResponse,
    ChatSessionResponse,
    CreateSessionRequest,
    SendMessageRequest
)
from app.assistant.service import AssistantService
from app.auth.dependencies import get_current_user
from app.core.database import AsyncSessionLocal, get_db
from app.core.exceptions import NotFoundException
from app.models.user import User

router = APIRouter(tags=["SOC AI Assistant Chat"])
logger = logging.getLogger(__name__)


@router.get("/assistant/sessions", response_model=List[ChatSessionResponse])
async def list_chat_sessions(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """List conversational investigation sessions for current analyst."""
    sessions = await AssistantService.list_sessions(db, current_user)
    return [ChatSessionResponse.model_validate(s) for s in sessions]


@router.post("/assistant/sessions", response_model=ChatSessionResponse)
async def create_chat_session(
    payload: CreateSessionRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Create a new conversational investigation session."""
    session = await AssistantService.create_session(
        db,
        current_user,
        title=payload.title or "New SOC Investigation"
    )
    return ChatSessionResponse.model_validate(session)


@router.get("/assistant/sessions/{session_id}/messages", response_model=List[ChatMessageResponse])
async def get_session_messages(
    session_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Retrieve full message history for target session."""
    messages = await AssistantService.get_messages(db, session_id, current_user)
    return [ChatMessageResponse.model_validate(m) for m in messages]


@router.post("/assistant/sessions/{session_id}/messages", response_model=ChatMessageResponse)
async def post_chat_message(
    session_id: uuid.UUID,
    payload: SendMessageRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Post query to SOC AI assistant with RAG grounding and return cited response."""
    msg = await AssistantService.send_message(
        db=db,
        session_id=session_id,
        user=current_user,
        content=payload.content,
        incident_id=payload.incident_id,
        answers=payload.answers,
        reply_to=payload.reply_to,
    )
    return ChatMessageResponse.model_validate(msg)



@router.post("/assistant/sessions/{session_id}/messages/stream")
async def stream_chat_message(
    session_id: uuid.UUID,
    payload: SendMessageRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Answer as an NDJSON stream: start, status*, delta* (answer text as it is written), blocks,
    done (the saved message) or error. Repeated questions with the same meaning come from the cache."""
    await AssistantService.get_messages(db, session_id, current_user)  # 404 before the stream starts

    async def events():
        # The stream outlives the request's dependency scope, so it uses its own session.
        async with AsyncSessionLocal() as session:
            try:
                async for event in AssistantService.answer_stream(
                    session, session_id, current_user, payload.content, payload.incident_id,
                    payload.answers, payload.reply_to,
                ):
                    event.pop("_message", None)
                    yield json.dumps(event, default=str) + "\n"
            except NotFoundException:
                yield json.dumps({"type": "error", "message": "Chat session not found"}) + "\n"
            except Exception as exc:  # report instead of cutting the stream
                logger.exception("Assistant stream failed")
                await session.rollback()
                yield json.dumps({"type": "error", "message": f"The assistant could not answer ({exc.__class__.__name__})"}) + "\n"

    return StreamingResponse(events(), media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
