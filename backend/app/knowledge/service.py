from typing import Any, Dict, List, Optional
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.vector_store import FAISSVectorStore
from app.core.exceptions import NotFoundException
from app.knowledge.schemas import KnowledgeQueryResult
from app.models.knowledge import KnowledgeDocument


class KnowledgeService:
    @staticmethod
    async def list_documents(
        db: AsyncSession,
        category: Optional[str] = None
    ) -> List[KnowledgeDocument]:
        query = select(KnowledgeDocument).where(KnowledgeDocument.is_active == True)
        if category:
            query = query.where(KnowledgeDocument.category == category)
        query = query.order_by(KnowledgeDocument.title.asc())
        result = await db.execute(query)
        return list(result.scalars().all())

    @staticmethod
    async def get_document(db: AsyncSession, doc_id: str) -> KnowledgeDocument:
        doc = await db.get(KnowledgeDocument, doc_id)
        if not doc:
            raise NotFoundException(f"Knowledge document {doc_id} not found")
        return doc

    @staticmethod
    def query_vector_store(query_text: str, top_k: int = 4) -> List[KnowledgeQueryResult]:
        vector_store = FAISSVectorStore.get_instance()
        raw_matches = vector_store.search(query_text, top_k=top_k, threshold=0.10)
        results = []
        for m in raw_matches:
            results.append(KnowledgeQueryResult(
                document_id=m.get("document_id", ""),
                title=m.get("title", ""),
                category=m.get("category", ""),
                text=m.get("text", ""),
                source=m.get("source"),
                relevance_score=m.get("relevance_score", 0.0)
            ))
        return results

