from typing import List, Optional
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.core.database import get_db
from app.knowledge.schemas import KnowledgeDocResponse, KnowledgeQueryRequest, KnowledgeQueryResult
from app.knowledge.service import KnowledgeService
from app.models.user import User

router = APIRouter(tags=["Knowledge Base & RAG"])


@router.get("/knowledge", response_model=List[KnowledgeDocResponse])
async def list_knowledge_documents(
    category: Optional[str] = Query(None),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Retrieve versioned MITRE ATT&CK techniques, NIST playbooks, and security advisories."""
    docs = await KnowledgeService.list_documents(db, category)
    return [KnowledgeDocResponse.model_validate(d) for d in docs]


@router.get("/knowledge/{doc_id}", response_model=KnowledgeDocResponse)
async def get_knowledge_document(
    doc_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Inspect full markdown content of a cybersecurity knowledge document."""
    doc = await KnowledgeService.get_document(db, doc_id)
    return KnowledgeDocResponse.model_validate(doc)


@router.post("/knowledge/query", response_model=List[KnowledgeQueryResult])
async def semantic_search_knowledge(
    payload: KnowledgeQueryRequest,
    current_user: User = Depends(get_current_user)
):
    """Semantic vector similarity search across indexed FAISS chunks."""
    results = KnowledgeService.query_vector_store(payload.query, top_k=payload.top_k)
    return results

