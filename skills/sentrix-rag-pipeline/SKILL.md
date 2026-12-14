---
name: sentrix-rag-pipeline
description: "How the SENTRIX AI knowledge base ingests documents and serves graph-augmented retrieval (LightRAG architecture): upload parsing (PDF/DOCX/TXT/paste), train-or-draft lifecycle and status fields, structure-aware chunking, the Granite embedding model, LLM + heuristic entity/relation extraction, the shared retrieval index, query modes, and how to test or extend it."
---

# SENTRIX AI Knowledge Ingestion & Graph RAG

## 1. Where Things Live
| Concern | File |
|---|---|
| Upload/train/delete/retrieve endpoints | `backend/app/knowledge/router.py` |
| Document lifecycle, dedupe, dispatch to Celery (in-process fallback), stats | `backend/app/knowledge/service.py` |
| Readers: PDF (pypdf), DOCX (python-docx), TXT/MD, pasted text | `backend/app/rag/parsers.py` |
| Structure-aware token chunking + sentence overlap | `backend/app/rag/chunker.py` |
| Embedding model (fastembed ONNX) + hash fallback | `backend/app/rag/embeddings.py` |
| Entity/relation extraction (LLM JSON + security heuristic) | `backend/app/rag/extraction.py` |
| Training orchestration, graph merge, delete | `backend/app/rag/pipeline.py` |
| In-memory index, snapshot publish, hot reload | `backend/app/rag/index.py` |
| Query modes (naive/local/global/hybrid/mix) | `backend/app/rag/retriever.py` |
| Celery task | `backend/app/workers/tasks.py::train_knowledge_document_task` |
| Models / migration | `backend/app/models/knowledge.py`, `alembic/versions/0003_rag_pipeline.py` |
| UI | `frontend/src/features/knowledge/` (`UploadKnowledgeModal`, `TrainingProgress`, `RetrievalPlayground`) |
| Graph explorer API | `backend/app/knowledge/graph_explorer.py` (`explore`, `entity_detail`; reads the in-memory index only) |
| Graph explorer UI | `frontend/src/features/knowledge/graph/`: `KnowledgeGraphPage`; `GraphCanvas` (2D, react-force-graph-2d) and `GraphCanvas3D` (react-force-graph-3d, lazy), sharing `graphModel`; `graphPhysics` + `PhysicsPanel`; `EntityInspector`; `graphEncoding` |
| Ask the graph (live trace) | `backend/app/knowledge/graph_ask.py` (`ask_stream`, NDJSON via `POST /knowledge/graph/ask`); trace fields in `retriever.py` (`match`, `via`, `from_entity_id`, chunk `entity_ids`, keywords); `stream_complete` in `app/llm/runtime.py`; UI `useGraphAsk` (replay timeline) + `GraphAskPanel` |

## 2. Lifecycle Contract (do not break)
- Upload **always** stores extracted text as `status=DRAFT`, `is_embedded=false`, `chunk_count=0`. Nothing is chunked or embedded until `POST /knowledge/{id}/train`.
- Training moves `QUEUED -> PROCESSING (stage CHUNKING/EMBEDDING/EXTRACTING/GRAPH/INDEXING, progress 0-100) -> INDEXED` or `FAILED` with `training_error`. Progress is committed in short transactions so the UI can poll.
- Only `INDEXED` documents (plus documents at stage `INDEXING` during publish) appear in the retrieval index. Drafts are never retrievable.
- Retraining replaces the document's previous contribution; counts must stay stable. Deleting removes chunks (FK cascade) and strips the document's fragments from entities/relations, deleting orphans.
- Every vector row carries `embedding_model`; the index only loads rows of the current model. Changing `EMBEDDING_MODEL` means rebuilding the image and retraining (seeds retrain automatically on bootstrap).

## 3. Changing Behaviour
- **Embedding model**: set `EMBEDDING_MODEL` (Docker build arg + env) to any `fastembed` `TextEmbedding.list_supported_models()` entry. Add a query/passage prefix in `_QUERY_PREFIXES` / `_PASSAGE_PREFIXES` if the model needs one (bge, nomic). Keep the chunk size within the model's window (Granite R2: 8192; bge/arctic: 512).
- **Chunk size/overlap**: `RAG_CHUNK_TOKEN_SIZE` (default 800) / `RAG_CHUNK_OVERLAP_TOKENS` (120, capped at 1/3 of the chunk).
- **New entity types / lexicon terms**: extend `ENTITY_TYPES` and the lexicons in `extraction.py`. Proper nouns that are also common words go in a `"capital"` lexicon; acronyms in an `"upper"` lexicon. Add a test in `tests/test_rag_pipeline.py` for both a positive match and a false positive.
- **LLM extraction cost**: `RAG_LLM_EXTRACTION=false` disables it; `RAG_EXTRACTION_MAX_CHUNKS_LLM` bounds calls per document; `RAG_EXTRACTION_CONCURRENCY` bounds parallelism. The LLM circuit breaker (shared with agents) stops calling a failed provider for 60 s.
- **Graph explorer encoding**:
  - A new entity type needs an `ENTITY_TYPES` entry in `graphEncoding.ts`, with a group and a shape not already used in that group (the test enforces this).
  - Do not add more colours. A node-link graph needs all-pairs colour separation, and only 3 categorical slots pass it on the dark surface.
- **Ask-the-graph trace**:
  - The trace must stay real retrieval output: add new trace fields in `retriever.py` (and `as_dict`), not by re-deriving them in `graph_ask.py`.
  - Event order is a contract with `useGraphAsk`: `start`, `keywords`, `entities`, `relations`, `subgraph`, `chunks`, `answer_start`, `answer_thinking`/`answer_delta`, `answer_done`, `done` (or `error`). The UI stages entities, relations and chunks only once `chunks` arrives, so every highlighted item is already on the canvas.
  - Answers stream through `stream_complete`. It never emits reasoning as text, raises `EMPTY_RESPONSE` if the budget ran out before any answer (the caller then falls back to `heuristic_answer`), and forwards `reasoning_effort` only to OpenRouter, where it is safe for every model.
  - The streaming endpoint must keep `X-Accel-Buffering: no`, or nginx buffers the whole trace.
  - Selection must stay on `dispatchAction`. Putting it in the memoized option re-runs the force layout on every click.
- **New file type**: add the extension to `SUPPORTED_EXTENSIONS`, a reader returning normalized text (Markdown headings help chunking), a magic-byte check, and the extension to `ACCEPTED_EXTENSIONS` in `knowledgeUi.ts`.

## 4. Security Rules
- Validate by extension **and** magic bytes; never execute or render uploaded content as HTML (the UI renders text only).
- Uploads are capped by `RAG_MAX_UPLOAD_MB` in the API and `client_max_body_size` in nginx; keep them consistent.
- Upload/train require role `analyst` or `admin`; delete requires `admin` or the uploader. All three are audited.
- Seeds and bootstrap must never call a paid LLM (`force_heuristic=True`, `RAG_LLM_EXTRACTION=false` on `bootstrap_admin`).

## 5. Testing
```bash
# Unit tests (mount source at /src so the baked model in /app/models stays visible)
docker run --rm -v "$PWD/backend:/src" -w /src -e PYTHONPATH=/src -e RAG_INDEX_PATH=/tmp/rag \
  sentrixai-backend python -m pytest tests/test_rag_pipeline.py tests/test_rag_and_agents.py -q
# Frontend
cd frontend && npx vitest run tests/knowledgeUpload.test.tsx tests/knowledgeGraph.test.tsx
```
Live checks: upload a multi-page PDF -> `DRAFT` and not retrievable; train -> `INDEXED` with chunks <= 800 tokens and graph nodes for CVE/technique/IOC; `POST /knowledge/retrieve` in all five modes; duplicate upload -> 409; 22 MB -> 413; retrain keeps stats stable; delete removes the document's chunks and exclusive nodes.
