import asyncio
from typing import List, Optional

from fastapi import APIRouter, Depends, File, Form, Query, Response, UploadFile, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.core.config import settings
from app.core.database import get_db
from app.core.exceptions import ForbiddenException, SentrixException, ValidationException
import json

from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.knowledge import graph_ask, graph_explorer
from app.knowledge.schemas import (
    KnowledgeWipeResponse,
    GraphEntityDetail,
    GraphExplorerResponse,
    KnowledgeChunkResponse,
    KnowledgeDocResponse,
    KnowledgeDocSummary,
    KnowledgeGraphResponse,
    KnowledgeQueryRequest,
    KnowledgeQueryResult,
    KnowledgeStatsResponse,
    KnowledgeTrainResponse,
    KnowledgeUploadResponse,
    RetrieveRequest,
    RetrieveResponse,
)
from app.knowledge.service import KnowledgeService, to_detail, to_summary
from app.models.user import User
from app.rag.parsers import DocumentParseError, parse_pasted_text, parse_upload

router = APIRouter(tags=["Knowledge Base & RAG"])

KNOWLEDGE_EDITOR_ROLES = {"admin", "analyst"}


async def get_knowledge_editor(current_user: User = Depends(get_current_user)) -> User:
    if current_user.role not in KNOWLEDGE_EDITOR_ROLES:
        raise ForbiddenException("Analyst or administrator role required to manage knowledge")
    return current_user


@router.get("/knowledge", response_model=List[KnowledgeDocSummary])
async def list_knowledge_documents(
    category: Optional[str] = Query(None),
    status_filter: Optional[str] = Query(None, alias="status"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """List knowledge documents with their ingestion & training status (no full text)."""
    docs = await KnowledgeService.list_documents(db, category, status_filter)
    return [to_summary(d) for d in docs]


@router.get("/knowledge/stats", response_model=KnowledgeStatsResponse)
async def knowledge_stats(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Pipeline/index health: documents per status, chunk/entity/relation counts, embedding model."""
    return await KnowledgeService.stats(db)


@router.post("/knowledge/upload", response_model=KnowledgeUploadResponse,
             status_code=status.HTTP_201_CREATED)
async def upload_knowledge_document(
    title: str = Form(..., min_length=3, max_length=255),
    category: str = Form("THREAT_RESEARCH"),
    source_reference: Optional[str] = Form(None, max_length=255),
    text: Optional[str] = Form(None),
    file: Optional[UploadFile] = File(None),
    current_user: User = Depends(get_knowledge_editor),
    db: AsyncSession = Depends(get_db)
):
    """Upload a PDF / DOCX / TXT / MD file or pasted text. Saved as DRAFT (not yet trained)."""
    has_file = file is not None and bool(file.filename)
    has_text = bool(text and text.strip())
    if has_file == has_text:
        raise ValidationException("Provide either a file or pasted text (exactly one)")

    limit = settings.RAG_MAX_UPLOAD_MB * 1024 * 1024
    try:
        if has_file:
            data = await file.read(limit + 1)
            if len(data) > limit:
                raise SentrixException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                                       f"File exceeds the {settings.RAG_MAX_UPLOAD_MB} MB upload limit",
                                       code="PAYLOAD_TOO_LARGE")
            parsed = parse_upload(file.filename, data)
            size = len(data)
        else:
            if len(text.encode("utf-8")) > limit:
                raise SentrixException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                                       f"Text exceeds the {settings.RAG_MAX_UPLOAD_MB} MB upload limit",
                                       code="PAYLOAD_TOO_LARGE")
            parsed = parse_pasted_text(text)
            size = len(text.encode("utf-8"))
    except DocumentParseError as exc:
        raise ValidationException(str(exc))

    doc = await KnowledgeService.create_document(
        db, current_user, parsed, title=title, category=category,
        source_reference=source_reference,
        original_filename=file.filename if has_file else None,
        file_size_bytes=size,
    )
    return KnowledgeUploadResponse(document=to_detail(doc), warnings=parsed.warnings)


@router.post("/knowledge/query", response_model=List[KnowledgeQueryResult])
async def semantic_search_knowledge(
    payload: KnowledgeQueryRequest,
    current_user: User = Depends(get_current_user)
):
    """Graph-augmented semantic search (chunk results only; see /knowledge/retrieve)."""
    return await asyncio.to_thread(
        KnowledgeService.query_vector_store, payload.query, payload.top_k, payload.mode)


@router.post("/knowledge/retrieve", response_model=RetrieveResponse)
async def retrieve_knowledge(
    payload: RetrieveRequest,
    current_user: User = Depends(get_current_user)
):
    """LightRAG-style retrieval returning chunks, entities and relationships."""
    from app.rag.retriever import retrieve

    result = await asyncio.to_thread(retrieve, payload.query, payload.mode, payload.top_k)
    return RetrieveResponse(**result.as_dict())


@router.get("/knowledge/graph/explore", response_model=GraphExplorerResponse)
async def explore_knowledge_graph(
    document_id: Optional[str] = Query(None),
    types: Optional[str] = Query(None, description="Comma-separated entity types"),
    q: Optional[str] = Query(None, max_length=120),
    limit: int = Query(250, ge=10, le=graph_explorer.MAX_NODES),
    focus: Optional[str] = Query(None, description="Entity id: return its neighbourhood"),
    depth: int = Query(1, ge=1, le=2),
    current_user: User = Depends(get_current_user),
):
    """Nodes and edges of the trained knowledge graph (what agents retrieve from)."""
    type_list = [t for t in (types or "").split(",") if t.strip()] or None
    return await asyncio.to_thread(
        graph_explorer.explore, document_id, type_list, q, limit, None, focus, depth)


class GraphAskRequest(BaseModel):
    query: str = Field(..., min_length=2, max_length=500)
    mode: str = Field("mix", pattern="^(naive|local|global|hybrid|mix)$")


@router.post("/knowledge/graph/ask")
async def ask_knowledge_graph(
    payload: GraphAskRequest,
    current_user: User = Depends(get_current_user),
):
    """Answer a question from the knowledge graph, streaming the retrieval trace as NDJSON.

    Events: start, keywords, entities, relations, subgraph, chunks, answer_start,
    answer_delta*, answer_done, done (or error). The explorer animates them on the graph.
    """
    async def events():
        try:
            async for event in graph_ask.ask_stream(payload.query.strip(), payload.mode):
                yield json.dumps(event, default=str) + "\n"
        except Exception as exc:  # report instead of cutting the stream
            yield json.dumps({"type": "error", "message": f"Graph query failed: {exc.__class__.__name__}"}) + "\n"

    return StreamingResponse(
        events(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/knowledge/graph/entity/{entity_id}", response_model=GraphEntityDetail)
async def knowledge_graph_entity(
    entity_id: str,
    current_user: User = Depends(get_current_user),
):
    """One graph node with its relationships, source chunks and documents."""
    return graph_explorer.entity_detail(entity_id)


@router.get("/knowledge/{doc_id}", response_model=KnowledgeDocResponse)
async def get_knowledge_document(
    doc_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Full extracted text plus training status of a knowledge document."""
    return to_detail(await KnowledgeService.get_document(db, doc_id))


@router.get("/knowledge/{doc_id}/chunks", response_model=List[KnowledgeChunkResponse])
async def get_knowledge_chunks(
    doc_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    return await KnowledgeService.list_chunks(db, doc_id)


@router.get("/knowledge/{doc_id}/graph", response_model=KnowledgeGraphResponse)
async def get_knowledge_graph(
    doc_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    return await KnowledgeService.document_graph(db, doc_id)


@router.post("/knowledge/{doc_id}/train", response_model=KnowledgeTrainResponse,
             status_code=status.HTTP_202_ACCEPTED)
async def train_knowledge_document(
    doc_id: str,
    current_user: User = Depends(get_knowledge_editor),
    db: AsyncSession = Depends(get_db)
):
    """Queue chunking, embedding and knowledge-graph extraction for a document."""
    dispatched = await KnowledgeService.request_training(db, current_user, doc_id)
    return KnowledgeTrainResponse(document_id=doc_id, status="QUEUED", dispatched_to=dispatched)


@router.post("/knowledge/{doc_id}/stop")
async def stop_knowledge_training(
    doc_id: str,
    current_user: User = Depends(get_knowledge_editor),
    db: AsyncSession = Depends(get_db)
):
    """Stop a document's training and roll back everything it did (chunks, embeddings, graph,
    learned detections, newly learned threats, unapproved emulations). The document returns to
    an untrained draft; the pipeline run is kept as CANCELLED for the audit trail."""
    doc = await KnowledgeService.get_document(db, doc_id)
    if current_user.role != "admin" and doc.uploaded_by != current_user.username:
        raise ForbiddenException("Only an administrator or the uploader can stop this training")
    removed = await KnowledgeService.stop_training(db, current_user, doc_id)
    return {"document_id": doc_id, "status": "DRAFT", "rolled_back": removed}


@router.delete("/knowledge", response_model=KnowledgeWipeResponse)
async def delete_all_knowledge(
    confirm: str = Query(..., description="Must be DELETE ALL"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Administrator only: delete every document, chunk, embedding, graph node/edge and learned pattern."""
    if current_user.role != "admin":
        raise ForbiddenException("Only an administrator can delete the whole knowledge base")
    if confirm != "DELETE ALL":
        raise ValidationException("Pass confirm=DELETE ALL to wipe the knowledge base")
    counts = await KnowledgeService.delete_all(db, current_user)
    return KnowledgeWipeResponse(**counts)


@router.delete("/knowledge/{doc_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_knowledge_document(
    doc_id: str,
    current_user: User = Depends(get_knowledge_editor),
    db: AsyncSession = Depends(get_db)
):
    """Delete a document, its chunks/embeddings and its graph contribution (admin or uploader)."""
    doc = await KnowledgeService.get_document(db, doc_id)
    if current_user.role != "admin" and doc.uploaded_by != current_user.username:
        raise ForbiddenException("Only an administrator or the uploader can delete this document")
    await KnowledgeService.delete_document(db, current_user, doc_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
