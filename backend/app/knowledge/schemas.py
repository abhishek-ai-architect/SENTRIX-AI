from datetime import datetime
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, ConfigDict, Field

KNOWLEDGE_CATEGORIES = (
    "MITRE_TECHNIQUE",
    "DEFENSIVE_PLAYBOOK",
    "THREAT_INTEL",
    "THREAT_RESEARCH",
    "INCIDENT_POLICY",
    "FINDINGS",
)
RetrievalMode = Literal["naive", "local", "global", "hybrid", "mix"]


class KnowledgeDocSummary(BaseModel):
    """List view: everything except the full extracted text."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    title: str
    category: str
    version: str
    source_reference: Optional[str]
    content_preview: str = ""
    chunk_count: int
    faiss_index_version: str
    is_active: bool
    created_at: datetime
    updated_at: datetime
    # ingestion
    source_type: str
    original_filename: Optional[str] = None
    mime_type: Optional[str] = None
    file_size_bytes: Optional[int] = None
    page_count: Optional[int] = None
    char_count: int = 0
    token_count: int = 0
    uploaded_by: Optional[str] = None
    # training status
    status: str
    is_embedded: bool
    training_stage: Optional[str] = None
    training_progress: int = 0
    training_error: Optional[str] = None
    training_started_at: Optional[datetime] = None
    trained_at: Optional[datetime] = None
    embedding_model: Optional[str] = None
    extraction_method: Optional[str] = None
    entity_count: int = 0
    relation_count: int = 0
    pattern_count: int = 0


class KnowledgeDocResponse(KnowledgeDocSummary):
    content: str


class KnowledgeUploadResponse(BaseModel):
    document: KnowledgeDocResponse
    warnings: List[str] = []


class KnowledgeTrainResponse(BaseModel):
    document_id: str
    status: str
    dispatched_to: str  # celery | in_process


class KnowledgeChunkResponse(BaseModel):
    id: str
    chunk_order: int
    heading: Optional[str]
    token_count: int
    content: str
    embedding_model: Optional[str]
    has_embedding: bool


class GraphEntity(BaseModel):
    id: str
    name: str
    entity_type: str
    description: str
    document_count: int
    chunk_count: int


class GraphRelation(BaseModel):
    id: str
    src_name: str
    tgt_name: str
    keywords: str
    description: str
    weight: float


class KnowledgeGraphResponse(BaseModel):
    document_id: str
    entities: List[GraphEntity]
    relations: List[GraphRelation]
    total_entities: int
    total_relations: int


class KnowledgeWipeResponse(BaseModel):
    documents: int
    chunks: int
    entities: int
    relations: int
    patterns: int


class KnowledgeStatsResponse(BaseModel):
    documents_total: int
    documents_by_status: Dict[str, int]
    chunks: int
    entities: int
    relations: int
    patterns: int = 0
    embedding_model: str
    embedding_dimension: int
    embedding_backend: str  # fastembed-onnx | hash-fallback
    index: Dict[str, Any]
    chunk_token_size: int
    chunk_overlap_tokens: int
    max_upload_mb: int


class KnowledgeQueryRequest(BaseModel):
    query: str = Field(..., min_length=3, max_length=500)
    top_k: int = Field(4, ge=1, le=10)
    mode: RetrievalMode = "mix"


class KnowledgeQueryResult(BaseModel):
    document_id: str
    title: str
    category: str
    text: str
    source: Optional[str]
    relevance_score: float


class RetrieveRequest(BaseModel):
    query: str = Field(..., min_length=3, max_length=1000)
    mode: RetrievalMode = "mix"
    top_k: int = Field(5, ge=1, le=20)


class RetrieveResponse(BaseModel):
    query: str
    mode: str
    chunks: List[Dict[str, Any]]
    entities: List[Dict[str, Any]]
    relations: List[Dict[str, Any]]
    latency_ms: float
    embedding_model: str
    index_version: str


# ------------------------------------------------------------------ graph explorer
class GraphExplorerNode(BaseModel):
    id: str
    name: str
    entity_type: str
    description: str
    degree: int
    chunk_count: int
    document_ids: List[str]
    matched: bool = False  # direct search hit (vs. pulled in as a neighbour)


class GraphExplorerEdge(BaseModel):
    id: str
    source: str
    target: str
    keywords: str
    description: str
    weight: float


class GraphExplorerDocument(BaseModel):
    id: str
    title: str
    category: str


class GraphExplorerResponse(BaseModel):
    nodes: List[GraphExplorerNode]
    edges: List[GraphExplorerEdge]
    total_nodes: int  # matching filters, before the node limit
    total_edges: int
    truncated: bool
    type_counts: Dict[str, int]
    documents: List[GraphExplorerDocument]
    index_version: str
    embedding_model: str


class GraphNeighbour(BaseModel):
    relation_id: str
    entity_id: str
    name: str
    entity_type: str
    keywords: str
    description: str
    weight: float


class GraphSourceChunk(BaseModel):
    chunk_id: str
    document_id: str
    title: str
    heading: Optional[str]
    excerpt: str


class GraphEntityDetail(BaseModel):
    id: str
    name: str
    entity_type: str
    description: str
    degree: int
    neighbours: List[GraphNeighbour]
    chunks: List[GraphSourceChunk]
    documents: List[GraphExplorerDocument]
