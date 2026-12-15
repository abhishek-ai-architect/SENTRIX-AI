from datetime import datetime
from typing import Any, Dict, List, Optional
import uuid
from pydantic import BaseModel, ConfigDict, Field


class ChatMessageResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    session_id: uuid.UUID
    role: str
    content: str
    citations: Optional[List[Dict[str, Any]]]
    model: Optional[str]
    blocks: Optional[List[Dict[str, Any]]] = None
    meta: Optional[Dict[str, Any]] = None
    created_at: datetime


class ChatSessionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    title: str
    created_at: datetime
    updated_at: datetime
    message_count: Optional[int] = 0



class CreateSessionRequest(BaseModel):
    title: Optional[str] = "New SOC Investigation"


class SendMessageRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=4000)
    incident_id: Optional[str] = None
    # Answers to a question block in an earlier assistant message: {question_id: value}
    answers: Optional[Dict[str, Any]] = None
    reply_to: Optional[str] = None

