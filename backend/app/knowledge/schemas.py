from datetime import datetime
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, ConfigDict, Field


class KnowledgeDocResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    title: str
    category: str
    version: str
    source_reference: Optional[str]
    content: str
    chunk_count: int
    faiss_index_version: str
    is_active: bool
    created_at: datetime
    updated_at: datetime



class KnowledgeQueryRequest(BaseModel):
    query: str = Field(..., min_length=3, max_length=500)
    top_k: int = Field(4, ge=1, le=10)


class KnowledgeQueryResult(BaseModel):
    document_id: str
    title: str
    category: str
    text: str
    source: Optional[str]
    relevance_score: float

