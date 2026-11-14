import asyncio
import os
import sys

# Ensure backend root is on sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from sqlalchemy import select
from app.ai.vector_store import FAISSVectorStore
from app.core.database import AsyncSessionLocal
from app.knowledge.default_docs import DEFAULT_KNOWLEDGE_DOCUMENTS
from app.models.knowledge import KnowledgeDocument


async def seed_knowledge_base():
    """Seed default MITRE ATT&CK techniques and defensive playbooks into DB and FAISS."""
    print("[SENTRIX AI] Seeding cybersecurity knowledge base and FAISS vector index...")
    vector_store = FAISSVectorStore.get_instance()
    chunks_to_index = []

    async with AsyncSessionLocal() as session:
        for doc_data in DEFAULT_KNOWLEDGE_DOCUMENTS:
            existing = await session.get(KnowledgeDocument, doc_data["id"])
            if not existing:
                doc = KnowledgeDocument(
                    id=doc_data["id"],
                    title=doc_data["title"],
                    category=doc_data["category"],
                    version=doc_data["version"],
                    source_reference=doc_data["source_reference"],
                    content=doc_data["content"],
                    chunk_count=1,
                    faiss_index_version="v1",
                    is_active=True
                )
                session.add(doc)
                print(f"  + Added knowledge document: {doc_data['title']}")

            chunks_to_index.append({
                "document_id": doc_data["id"],
                "title": doc_data["title"],
                "category": doc_data["category"],
                "text": f"{doc_data['title']}\n{doc_data['content']}",
                "source": doc_data["source_reference"]
            })

        await session.commit()

    # Re-index chunks in FAISS
    added = vector_store.add_documents(chunks_to_index)
    print(f"[SENTRIX AI] Indexed {added} knowledge chunks into FAISS vector store successfully.")


if __name__ == "__main__":
    asyncio.run(seed_knowledge_base())

