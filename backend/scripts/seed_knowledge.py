import asyncio
import hashlib
import os
import sys

# Ensure backend root is on sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from sqlalchemy import func, select

from app.core.database import AsyncSessionLocal
from app.knowledge.default_docs import DEFAULT_KNOWLEDGE_DOCUMENTS
from app.learning.store import backfill_patterns
from app.models.audit import AuditLog
from app.models.knowledge import DOC_STATUS_DRAFT, DOC_STATUS_INDEXED, KnowledgeChunk, KnowledgeDocument
from app.rag.embeddings import EmbeddingModel
from app.rag.index import rebuild_from_db
from app.rag.pipeline import train_document
from app.rag.tokenizer import count_tokens


async def seed_knowledge_base():
    """Seed curated MITRE ATT&CK / NIST documents and train them through the RAG pipeline.

    Idempotent: a seeded document is (re)trained only when it is not INDEXED with the
    current embedding model (first boot, model change, or migration from the legacy store).
    Seeds always use the deterministic extractor so bootstrap never calls a paid LLM.
    """
    from app.emulation.service import seed_catalog

    async with AsyncSessionLocal() as session:
        seeded = await seed_catalog(session)
    print(f"[SENTRIX AI] Threat catalogue: {seeded}")

    model = EmbeddingModel.get()
    print(f"[SENTRIX AI] Seeding knowledge base (embedding model: {model.model_name}, dim={model.dim})")
    to_train = []

    restore = os.getenv("SEED_RESTORE_DELETED", "").lower() in ("1", "true", "yes")
    async with AsyncSessionLocal() as session:
        # Defaults an administrator deleted stay deleted (SEED_RESTORE_DELETED=1 brings them back).
        deleted = set() if restore else set((await session.execute(
            select(AuditLog.resource_id).where(AuditLog.action == "KNOWLEDGE_DOCUMENT_DELETED")
        )).scalars().all())
        for doc_data in DEFAULT_KNOWLEDGE_DOCUMENTS:
            content = doc_data["content"]
            doc = await session.get(KnowledgeDocument, doc_data["id"])
            if not doc and doc_data["id"] in deleted:
                print(f"  - Skipped deleted default: {doc_data['title']}")
                continue
            if not doc:
                doc = KnowledgeDocument(
                    id=doc_data["id"],
                    title=doc_data["title"],
                    category=doc_data["category"],
                    version=doc_data["version"],
                    source_reference=doc_data["source_reference"],
                    content=content,
                    chunk_count=0,
                    faiss_index_version="none",
                    is_active=True,
                    status=DOC_STATUS_DRAFT,
                )
                session.add(doc)
                print(f"  + Added knowledge document: {doc_data['title']}")
            doc.source_type = "SEEDED"
            doc.mime_type = "text/markdown"
            doc.char_count = len(content)
            doc.token_count = count_tokens(content)
            doc.content_hash = hashlib.sha256(content.encode("utf-8")).hexdigest()
            doc.uploaded_by = "system"
            chunks = (await session.execute(
                select(func.count()).select_from(KnowledgeChunk)
                .where(KnowledgeChunk.document_id == doc.id,
                       KnowledgeChunk.embedding_model == model.model_name)
            )).scalar_one()
            if doc.status != DOC_STATUS_INDEXED or doc.embedding_model != model.model_name or not chunks:
                to_train.append(doc.id)
        await session.commit()

    for doc_id in to_train:
        result = await train_document(doc_id, AsyncSessionLocal, force_heuristic=True)
        print(f"  * Trained {doc_id}: {result}")

    # Patterns learned before the threat catalogue existed: link each to its threat in place.
    from app.learning.store import link_unlinked_patterns

    async with AsyncSessionLocal() as session:
        linked = await link_unlinked_patterns(session)
        await session.commit()
    if linked:
        print(f"  * Linked {linked} previously learned pattern(s) to the threat catalogue")
    learned = await backfill_patterns(AsyncSessionLocal)
    if learned:
        print(f"  * Learned detection patterns for {len(learned)} previously trained document(s): {learned}")

    async with AsyncSessionLocal() as session:
        index = await rebuild_from_db(session)
    print(f"[SENTRIX AI] RAG index {index.version}: {len(index.chunks)} chunks, "
          f"{len(index.entities)} entities, {len(index.relations)} relations.")


if __name__ == "__main__":
    asyncio.run(seed_knowledge_base())
