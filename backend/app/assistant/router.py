from typing import List
import uuid
from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant.schemas import (
    ChatMessageResponse,
    ChatSessionResponse,
    CreateSessionRequest,
    SendMessageRequest
)
from app.assistant.service import AssistantService
from app.auth.dependencies import get_current_user
from app.core.database import get_db
from app.models.user import User

router = APIRouter(tags=["SOC AI Assistant Chat"])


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

