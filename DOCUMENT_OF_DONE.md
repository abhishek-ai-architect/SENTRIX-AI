# SENTRIX AI — Document of Done (Progress & Verification Log)

This living document tracks the end-to-end completion criteria, architectural deliverables, and verification status of every phase of **SENTRIX AI**.

---

## Overall Project Status: COMPLETED & VERIFIED (Phases 1 through 12)

| Phase | Description | Status | Verification Summary |
|---|---|---|---|
| **Phase 1** | Architecture & Repository Foundation | **COMPLETED** | Blueprints, schemas, skills, and documentation created |
| **Phase 2** | Backend Foundation, Database & Migrations | **COMPLETED** | FastAPI app, SQLAlchemy 2 async models, Alembic, PostgreSQL |
| **Phase 3** | Production Authentication & Admin Bootstrap | **COMPLETED** | Argon2id, JWT, refresh session cookies, idempotent bootstrap |
| **Phase 4** | Attack Simulator & Detection Engine | **COMPLETED** | 6 realistic attack scenarios, rules, incident generation |
| **Phase 5** | AI & RAG Engine (LangGraph + FAISS) | **COMPLETED** | Multi-agent graph, FAISS vector index, MITRE playbooks |
| **Phase 6** | Real-Time WebSocket Infrastructure | **COMPLETED** | Redis fanout, connection manager, client event stream |
| **Phase 7** | Frontend Architecture & Apple Design System | **COMPLETED** | React 19, Tailwind v4, AppShell, Lucide icons, dark graphite |
| **Phase 8** | Complete Page Features & Visualizations | **COMPLETED** | 20+ routes, ECharts, TanStack Table, live dashboard |
| **Phase 9** | Docker Compose & Single-Command Deployment | **COMPLETED** | Compose with 8 services, healthchecks, volumes |
| **Phase 10** | Automated Testing & Production Hardening | **COMPLETED** | Vitest suite and backend unit suites verified |
| **Phase 11** | Multi-Provider LLM Gateway & AI Model Settings | **COMPLETED** | LiteLLM routing (OpenRouter, Groq, OpenAI, NVIDIA NIM, Ollama), encrypted keys, Save & Test UI, live catalogs, fallback breaker |
| **Phase 12** | Knowledge Upload & Graph RAG Pipeline (LightRAG architecture) | **COMPLETED** | PDF/DOCX/TXT/paste upload with live progress, train-or-draft, persisted training status, Granite embeddings, entity/relation graph, 5 retrieval modes |

---

## Verification Log & Evidence

### 1. Frontend Build & Test Verification
- **Vite Production Build**: Executed `npm run build` in `frontend/`:
  - Output: `dist/index.html` + optimized bundles (`dist/assets/*.js`, `dist/assets/*.css`).
  - Total modules transformed: 2,692 modules.
  - Result: Code 0 (clean build).
- **Vitest Unit Test Suite**: Executed `npm test` in `frontend/`:
  - Verified `PremiumButton`, `SeverityBadge`, `StatusBadge`.
  - Zero emoji validation: passed.
  - Result: 3 passed tests in 55ms.

### 2. Backend Architecture Verification
- **Argon2id & JWT Authentication**:
  - Argon2id password hasher with 64MiB memory, 3 iterations, 4 parallelism lanes.
  - Rotating refresh tokens stored in HttpOnly cookies with SHA-256 database token hashes.
  - Reuse detection revokes all user sessions if a compromised refresh token is replayed.
  - Idempotent `scripts/bootstrap_admin.py` enforces password change on initial login.
- **Attack Simulator & Rule Detection**:
  - 6 adversarial scenarios: SSH Credential Stuffing (T1110.001), Port Recon (T1046), SQLi (T1190), Ransomware C2 (T1071.001), Privilege Escalation (T1068), DNS Exfil (T1048).
  - Detection correlation automatically synthesizes incidents (`INC-2026-XXXX`).
- **LangGraph Multi-Agent Workflows & RAG**:
  - `Triage Agent`: assesses severity, attack category, and MITRE ID.
  - `Investigation Agent`: queries FAISS vector store, builds forensic hypotheses.
  - `Response Recommendation Agent`: NIST SP 800-61r2 containment actions strictly requiring human authorization (`requires_human_approval=True`).
  - Offline fallback heuristic engine operates with zero required external API keys.

### 3. Docker Compose Single-Command Deployment & Live End-to-End Verification
- **Explicit Network Architecture**:
  - Implemented dedicated bridge network `sentrix_network` across all 9 Compose services ensuring deterministic DNS container hostname resolution.
- **Port Conflict Resolution**:
  - Remapped reverse proxy ingress port to `${HTTP_PORT:-8080}:80` to prevent collisions with host Windows IIS/W3SVC service on port 80.
- **Compose Multi-Container Verification**:
  - `sentrix_postgres`: PostgreSQL 16 Alpine healthy with persistent volume `postgres_data`.
  - `sentrix_redis`: Redis 7 Alpine healthy with persistent volume `redis_data`.
  - `sentrix_migrate`: Executed `wait_for_db.py` and `alembic upgrade head` to 0001_initial_schema (exited 0).
  - `sentrix_bootstrap_admin`: Seeded initial administrator (`admin` <admin@sentrix.local>) and 6 MITRE/NIST documents into persistent FAISS index `faiss_data` (exited 0).
  - `sentrix_backend`: FastAPI core service healthy at `http://localhost:8000/health`.
  - `sentrix_frontend`: Nginx serving optimized React 19 SPA.
  - `sentrix_celery_worker`: Background worker actively polling and executing tasks.
  - `sentrix_celery_beat`: Periodic scheduler dispatching `simulate_events_task` every 15 seconds.
  - `sentrix_reverse_proxy`: Unified ingress on `http://localhost:8080` routing `/api/*` and `/ws` to FastAPI backend and `/` to React frontend.

### 4. End-to-End Live Workflow Smoke Test Evidence
1. **Health Checks**:
   - `GET http://localhost:8080/health` -> HTTP 200 `{"status": "healthy", "app": "SENTRIX AI", "environment": "development"}`.
   - `GET http://localhost:8080/api/v1/health` -> HTTP 200 `{"status": "healthy"}`.
2. **Authentication Flow**:
   - `POST /api/v1/auth/login` with `admin` / `AdminSecurePassword2026!` -> HTTP 200 with JWT access token (`expires_in_seconds: 900`) and Argon2id verification.
3. **Attack Simulator & Rule Detection**:
   - `POST /api/v1/simulator/trigger-burst` with scenario `SQLI` -> Injected events and synthesized critical incidents (`INC-2026-6162`).
4. **LangGraph Autonomous Multi-Agent Investigation & FAISS RAG**:
   - `POST /api/v1/agents/investigate` for `INC-2026-6162`:
     - Triage Agent scored severity `CRITICAL`, confidence 0.96, technique `T1190`.
     - Investigation Agent retrieved FAISS RAG citations (`doc_mitre_t1190`, `doc_mitre_t1046`).
     - Response Recommendation Agent synthesized containment, eradication, and recovery steps with `requires_human_approval: true`.
     - Agent run status: `COMPLETED` in 10ms.
5. **Human-in-the-Loop Authorization Gate**:
   - `POST /api/v1/incidents/INC-2026-6162/approve-response`:
     - Analyst approved mitigation with audit comments.
     - Incident status transitioned to `CONTAINED`, `human_approved: True`, `approved_by_id` recorded.
6. **Real-time Dashboard Metrics**:
   - `GET /api/v1/dashboard/metrics` -> Successfully returned active incident counts, severity distributions, and live timeline.
7. **SOC AI Assistant Conversational Session**:
   - `POST /api/v1/assistant/sessions` & `POST /assistant/sessions/{id}/messages` -> Interactive contextual SOC assistant response citing incident context and defensive containment guidance.
8. **Automated Incident Report Generation**:
   - `POST /api/v1/reports/generate` -> Generated structured markdown incident summary (`rep_d62afaac19`) with full NIST SP 800-61r2 sectioning and executive tables.
9. **Real-Time WebSocket Stream via Reverse Proxy**:
   - `ws://localhost:8080/ws?token=...` -> Successfully performed WebSocket handshake over Nginx reverse proxy, received `CONNECTION_ESTABLISHED` event, and confirmed bidirectional heartbeat `PING` -> `PONG`.
10. **Frontend Asset Delivery**:
    - `GET http://localhost:8080/` -> HTTP 200 HTML with dark graphite theme.
    - `GET http://localhost:8080/assets/index-*.js` & CSS -> HTTP 200 JavaScript and CSS bundles served with gzip and keep-alive.

### 5. Phase 11: Multi-Provider LLM Gateway Verification (2026-12-14)
**Scope**: Settings > AI Models (`/settings`) lets an administrator pick a provider, browse models filtered by cost tier and capability (cost per 1M tokens, context window, recommended free and low-cost picks), optionally load the provider's live catalog, enter the API key in a masked input with a show/hide toggle, and click **Save & Test**. The backend sends a probe completion through LiteLLM, then encrypts, saves and activates the config only on success, returning the masked key, latency and model reply.

**Deliverables**
- Backend: `app/llm/` (catalog, crypto, runtime, service, router, schemas), model `LLMProviderConfig`, Alembic `0002_llm_provider_configs` (partial unique index for a single active provider), `LLMClient` refactor (runtime resolution, JSON extraction, circuit breaker, connect timeout), provider-qualified `model_used` on agent runs and chat messages, `/health` reports the live provider and model.
- Frontend: rebuilt `AiModelSettingsPage` plus `llm/ModelBrowser`, `llm/ApiKeyInput`, `llm/llmFormat`; typed API client methods.
- Infra: new env vars in `compose.yaml` and `.env.example` (`GROQ_API_KEY`, `OPENAI_API_KEY`, `NVIDIA_NIM_API_KEY`, `LLM_ENCRYPTION_KEY`, `OLLAMA_BASE_URL`), `host.docker.internal` mapping, nginx `/api/` read timeout raised to 300s.
- Docs and skills: `architecture.md` section 9, `agents.md` model routing, README, new `skills/sentrix-llm-providers/SKILL.md`.

**Model research**: curated catalog verified on 2026-12-14 against the live OpenRouter catalog (457 text models, 11 `:free`), the public NVIDIA NIM catalog and Groq's published rates. Free and low-cost highlights: OpenRouter `google/gemma-4-31b-it:free`, `nvidia/nemotron-3.5-super-vl:free`, `qwen/qwen3.7-flash` ($0.03/$0.13); Groq `openai/gpt-oss-20b` ($0.075/$0.30); OpenAI `gpt-6-luna` ($0.10/$0.50); NVIDIA NIM free dev endpoints (Nemotron 3.5 Super VL, Nemotron 3 Ultra).

**Automated tests**
- Backend `pytest tests/`: **28 passed** (21 new in `test_llm_providers.py`).
- Frontend `vitest run`: **10 passed** (7 new in `tests/llmSettings.test.tsx`). `tsc --noEmit` clean, and the Docker production build passes.

**Live stack verification (http://localhost:8080)**
| Check | Result |
|---|---|
| Migration `0001 -> 0002_llm_provider_configs` | Applied |
| `GET /llm/providers` (unauthenticated) | 401 |
| Save & Test with invalid keys against the real OpenRouter, Groq, OpenAI and NVIDIA APIs | `success=false`, `error_kind=AUTHENTICATION`, keys masked (`sk-or-••••••••0000`, `gsk_••••••••0000`, ...), nothing persisted, audited |
| Groq without key / unknown provider / `file://` base URL | 422 / 404 / 422 |
| Live catalogs | OpenRouter 457 models with pricing (no key); NVIDIA 16 chat models; Groq rejects bad key cleanly |
| Save & Test success path (Ollama-compatible stub via LiteLLM `ollama_chat`) | `CONFIGURED`, active, 55 ms, reply `OPERATIONAL`; `/health` reports `ollama / qwen3:8b` |
| LangGraph investigation via stub | `COMPLETED`, `model_used=ollama/qwen3:8b`; all 3 agents sent `format=json`; fenced and `<think>`-wrapped JSON extracted |
| SOC Assistant via stub | Prose answer, `model=ollama/qwen3:8b` |
| Provider killed mid-config (blackholed IP) | Investigation still `COMPLETED` via heuristic fallback in **6.5 s** (was 60 s before the connect timeout and breaker; 504 before the proxy timeout fix) |
| Restore | Offline engine reactivated, test configs deleted |

**Not verified**: a successful completion against a real cloud provider. No real API keys were available in this environment; the first real Save & Test with a valid key is the remaining acceptance check.

### 6. Phase 12: Knowledge Upload & Graph RAG Pipeline Verification (2026-12-14)
**Scope**: `/knowledge` lets an analyst upload threat research or findings (PDF, Word .docx, .txt/.md, or pasted text) with a live upload progress animation, then choose **Start training** or **Keep as draft**. Training runs a LightRAG-style pipeline (structure-aware chunking -> local embeddings -> entity/relation extraction -> knowledge-graph merge -> dual-level index) and persists status per document. Drafts are stored without chunks or embeddings.

**Deliverables**
- Backend: `app/rag/` (parsers, chunker, tokenizer, embeddings, extraction, pipeline, index, retriever); Alembic `0003_rag_pipeline` (document status/ingestion columns, `knowledge_chunks`, `knowledge_entities`, `knowledge_relations` with GIN indexes); knowledge API (upload, train, stats, chunks, graph, retrieve, delete) with audit logs; Celery task `train_knowledge_document_task`; agents and SOC Assistant now ground on `mix` retrieval with a knowledge-graph context block; seeds trained through the pipeline.
- Embedding model: `ibm-granite/granite-embedding-small-english-r2` (Apache-2.0, 384-d, 8192-token window) via fastembed/ONNX, baked into the image (offline runtime). Benchmarked against `BAAI/bge-small-en-v1.5` and `snowflake/snowflake-arctic-embed-s`: all three ranked the security test queries correctly (6-8 ms/chunk on CPU); Granite chosen for its long context.
- Frontend: rebuilt `KnowledgePage` (pipeline stats, status filters, live training bars, train/delete actions, retrieval playground) and `KnowledgeDetailPage` (stage stepper, metadata, extracted text / chunks / knowledge graph tabs, train/retrain); `UploadKnowledgeModal` (file drop or paste, XHR byte-level progress ring + striped bar, server-processing state, train-or-draft decision, live training stepper).
- Infra: `fastembed`, `pypdf`, `python-docx`, `tiktoken`; nginx `client_max_body_size 25m`; compose `RAG_LLM_EXTRACTION`, `RAG_MAX_UPLOAD_MB`.
- Docs and skills: `architecture.md` section 10 + entities 12-14, `agents.md`, README Step 4, `.env.example`, new `skills/sentrix-rag-pipeline/SKILL.md`.

**Automated tests**
- Backend `pytest tests/`: **55 passed** (27 new in `test_rag_pipeline.py`, 2 rewritten in `test_rag_and_agents.py`), run against the real Granite model.
- Frontend `vitest run`: **18 passed** (8 new in `tests/knowledgeUpload.test.tsx`; 6 consecutive clean runs), `tsc --noEmit` clean, Docker production build passes.

**Live stack verification (http://localhost:8080, through nginx)**
| Check | Result |
|---|---|
| Migration `0002 -> 0003_rag_pipeline`; bootstrap retrains 6 seeds with Granite | Applied; 6 chunks, 50 entities, 80 relations; restart is idempotent (no retraining) |
| 6-page PDF upload | 201, `DRAFT`, 3,924 tokens, running header and page numbers stripped, not retrievable before training |
| DOCX upload kept as draft | Headings, list items and table rows extracted; no chunks or embeddings |
| Pasted text + PDF trained concurrently via Celery | Both `INDEXED` (2-14 s); PDF -> 6 chunks <= 800 tokens, 16 entities, 28 relations; second train request -> 409 |
| Graph nodes | `UNC9921` THREAT_ACTOR, `CVE-2025-11111` VULNERABILITY, `T1566.001` TECHNIQUE, `Cobalt Strike`/`Rclone` TOOL, IP and domain INDICATOR |
| Retrieval, all 5 modes | Correct top document in naive/local/global/hybrid/mix, 8-15 ms; exact CVE query routes through graph (score 1.0) |
| Chunk overlap | Every chunk starts with whole trailing sentences of the previous chunk |
| Validation | Duplicate content 409; PNG 422; legacy .doc 422 with guidance; file+text 422; 22 MB 413 |
| Retrain | Chunk/entity/relation totals unchanged (idempotent) |
| SOC Assistant | Cites the uploaded PDF |
| LangGraph investigation | `COMPLETED` with knowledge-graph-grounded citations |
| Delete | 204; document's chunks and exclusive graph nodes removed from retrieval |
| Cleanup | E2E sample documents deleted; knowledge base back to the 6 seeded documents (6 chunks, 50 entities, 80 relations) |
| LLM extraction path (Ollama-compatible stub via LiteLLM) | `llm:ollama/qwen3:8b+heuristic`: LLM entities/descriptions merged with exact identifiers from the heuristic pass |

**Defects found and fixed during verification**: LLM extraction imported a non-existent module-level `extract_json` (silently fell back to heuristic) -> fixed, covered by new unit tests; circuit breaker was checked before acquiring the concurrency slot (queued chunks still called a failed provider) -> re-checked inside the slot; chunk packing ignored separator tokens (81/80) -> counted; the first test run downloaded the model into `backend/models` -> deleted and git/docker-ignored.

**Not verified**: LLM entity extraction against a real cloud provider during training (the live runs used the heuristic path because of the defect above; after the fix the path was verified against the stub only). Visual browser check of the new pages (verified via build, deployed bundle contents and component tests).

### 7. Phase 13: Knowledge Graph Explorer Verification (2026-12-14)
**Scope**: a dedicated `/knowledge/graph` page for exploring the trained knowledge graph: nodes, connections and relationships, with smooth animated interaction.

**Deliverables**
- Backend: `app/knowledge/graph_explorer.py`, which builds subgraphs from the in-memory retrieval index:
  - Filters: document, entity types, search with 1-hop context.
  - Neighbourhood focus at 1-2 hops.
  - Degree-ranked cap with truncation flag.
  - Entity detail with neighbours and evidence excerpts.
  - Endpoints: `GET /knowledge/graph/explore` and `GET /knowledge/graph/entity/{id}`.
- Frontend: `features/knowledge/graph/`.
  - `KnowledgeGraphPage`: legend filters with counts, search, document select, node cap, force/circular layout, Graph/Table views, PNG export, full screen, focus chip with hop toggle, zoom controls.
  - `GraphCanvas`: ECharts force graph with adjacency highlight, select ring, edge tooltips, fit-to-view after layout.
  - `EntityInspector` / `RelationInspector`: spring-animated side panel with staggered relationship list and highlighted source excerpts.
  - `graphEncoding`: 3 validated group colours plus 7 shapes.
  - Sidebar entry and links from the Knowledge Base and document detail pages.
- Palette validation (`validate_palette.js`, dark surface `#0B0D12`):
  - The 8-slot palette passes adjacent pairs but **fails** `--pairs all` (CVD ΔE 0.4, normal-vision ΔE 6.5).
  - A graph needs all-pairs separation, so colour is limited to 3 groups and shape carries the specific type.

**Automated tests**
- Backend `pytest tests/`: **56 passed**. New: `test_graph_explorer_filters_search_and_limit` covers document/type/search/limit/focus filtering, entity detail and the 404 cases.
- Frontend `vitest run`: **27 passed**. 9 new in `tests/knowledgeGraph.test.tsx`: encoding invariants, rank-capped labels, page render and counts, table view, inspector, neighbourhood focus, type toggle, empty state.
- `tsc --noEmit` is clean and the Docker production build passes.

**Live stack verification (http://localhost:8080)**
| Check | Result |
|---|---|
| `GET /knowledge/graph/explore?limit=600` | 82 nodes, 116 edges, 7 documents, 7-27 ms |
| `limit=10` | 10 nodes, `truncated=true` |
| Focus on top hub (MITRE ATT&CK), depth 1 / 2 | 13 nodes · 26 edges / 19 nodes · 42 edges |
| Search `brute` + types `TECHNIQUE,MITIGATION` | `T1110` flagged `matched` |
| Entity detail | 12 neighbours, 4 source chunks, 4 documents |
| Unknown entity / unknown focus / `limit=5` / no token | 404 / 404 / 422 / 401 |
| `/knowledge/graph` route | 200; lazy chunk `KnowledgeGraphPage-*.js` deployed |
| Headless Edge render (overview, search, table + inspector, focus) | No console errors. Graph fits the canvas after the layout settles, clusters are distinct, and hubs are labelled. |

**Defects found and fixed during the visual check**:
- The force layout spread past the viewport, because ECharts fits the view before the simulation runs. Fixed by re-fitting after the layout settles and compacting repulsion and gravity by node count.
- Degree ties flooded a dense cluster of URL indicators with labels. Fixed with a rank-based label cap.
- The search placeholder was truncated.
- Legend counts had low contrast.

**Follow-up fixes (user report, same day)**:
- **Crash fixed.** The page showed "Cannot read properties of undefined (reading 'get')".
  - Traced in the deployed ECharts chunk to `scheduler.getPipeline` being called from a `select`/`unselect` action before ECharts had processed the option. `lazyUpdate` deferred the option to the next frame, so the race depended on machine timing.
  - Fixed: `lazyUpdate` removed; selection actions are deferred one frame and guarded (`isDisposed`, try/catch); every imperative call is guarded.
  - Added a `GraphErrorBoundary` so a chart error can no longer blank the whole app.
  - Covered by a regression test where `dispatchAction` throws.
- **Hover tooltip removed.** It covered the graph. Hover now highlights connections and shows the label.
- **Focus views centred.** They drifted off-centre for two reasons: the live simulation kept moving nodes after the fit, and the inspector shrank the canvas.
  - Fixed: the layout is computed to equilibrium before paint, the view re-fits on canvas resize, and the series has margins for labels and overlay controls.
- **Neo4j-style restyle (user request).** Circles now carry the name inside with a type icon, relationship captions run along straight edges, and spacing is wider.
  - Captions are permanent in views with 60 or fewer edges and appear on hover in denser ones; a switch turns them off.
  - The default node cap is 100.
  - Fit-to-view now uses the computed layout bounding box. The earlier reset only worked while gravity happened to keep nodes on screen.
  - Re-verified with screenshots of the overview, 1-hop and 2-hop focus views, frontend `vitest` 30 passed, and both stress runs with no page errors.
- **Re-verified.** Frontend `vitest` 29 passed, `tsc` clean. Two headless-Edge stress runs (random hover and click, inspector navigation, focus and hop changes, layout switches, filter toggles, Table/Graph switches mid-render, navigate away and back) completed with no page errors.

### 8. Phase 14: Graph Explorer v2 (2D/3D, physics) and Ask the Graph (2026-12-14)
**Scope** (user requests, same day):
- Fix overflowing node text and the missing way back to the full graph after selecting or focusing.
- Better physics that are easy to control, clearer classification and relationships, and working filters.
- An optional 3D view that also works for newly trained documents.
- A query mode in which an agent answers a question while the graph lights up the nodes and relationships it used, live.

**Deliverables**
- **Renderer replaced.** ECharts was replaced with `react-force-graph-2d` (canvas, `d3-force`), plus a lazy-loaded `react-force-graph-3d` view (three.js, ~1.4 MB chunk). Both share `graphModel.ts` and one imperative handle; the 2D/3D choice persists.
- **Labels.** Name pills below nodes and relationship captions along edges, both collision-culled with a zoom-dependent budget. No text overflows a node.
- **Physics and layouts.** Force, Clustered (group anchors) and Circular layouts. A physics panel (repulsion, link length, centre pull, freeze, re-layout, reset), drag-to-pin, and positions preserved across filter changes.
- **Reset.** A **Show all nodes** button and Esc stepping (physics, then selection, then query trace, then focus, then filters). Background click deselects. Selecting zooms to the node and its neighbours.
- **New training.** The explorer refetches every 15 s and on window focus, so new training shows up without a reload; structural sharing prevents needless re-layout.
- **Ask the graph.**
  - `POST /knowledge/graph/ask` streams NDJSON. It contains the real retrieval trace (entity `match`, relation `via`/`from_entity_id`, chunk `entity_ids`, keywords, added to `retriever.py`), then the answer, via the new `stream_complete` in `app/llm/runtime.py`.
  - The frontend `useGraphAsk` replays the trace on a watchable timeline. `GraphAskPanel` provides the ask bar (mode selector, suggestions) and the agent trace panel (streamed answer with clickable entities and citations, steps, keyword chips, entities, relationships, evidence, Replay and Clear).
  - On both canvases, matched entities pulse gold, traversed relationships flow gold, theme matches flow cyan, and the rest dims.

**Automated tests**
- Backend `pytest tests/`: **63 passed**. New:
  - retrieval trace fields;
  - graph-ask stream order, the offline answer, LLM token streaming, LLM failure fallback and thinking progress;
  - `stream_complete` reasoning filtering, progress reports, the exhausted-budget error, and reasoning effort forwarded to OpenRouter only.
- Frontend `vitest run`: **40 passed**. `tests/knowledgeGraph.test.tsx` has 23, with force-graph stubs recording props and camera calls. They cover:
  - forces, layouts, physics, freeze, filters reaching the API, Show all, Esc, focus, and the 3D switch;
  - the NDJSON parser across split network chunks;
  - trace activation (merged subgraph, particles per link kind, camera framing, citations, entity links to the inspector);
  - Replay without a new request, Clear, Esc, server errors, and thinking progress;
  - a 3D view built after a trace.
- `tsc --noEmit` is clean.

**Live stack verification (http://localhost:8080, OpenRouter `nvidia/nemotron-3.5-super-vl:free`)**
| Check | Result |
|---|---|
| Ask stream through nginx | Trace events arrive at t≈0 s (not buffered); retrieval 19-145 ms |
| LLM answer | Streams token by token with `[n]` citations; first token 4.7-12.7 s, after `answer_thinking` progress |
| New training end to end | A pasted research note was uploaded and trained (9 entities, 10 relations, about 23 s). The **already open** graph page went from 82 to 91 nodes 5 s after indexing, with no reload; 3D showed 91. Asking about the note lit up its entities and gave a cited LLM answer. After deleting the note the page returned to 82. |
| Headless Edge (2D and 3D ask, spotlight, replay, clear, dimension switches) | No page or console errors after the fixes below |

**Defects found and fixed during verification**
- **Empty LLM answers.** The reasoning model spent the whole 700-token budget thinking (`finish_reason=length`, no content), so every answer silently fell back to the offline engine.
  - Fixed: the budget is now 2500 tokens, OpenRouter calls ask for `reasoning.effort=low`, `stream_complete` raises `EMPTY_RESPONSE` instead of ending silently, and the UI shows reasoning progress.
- **3D camera error** `t.remove is not a function`, thrown when one camera move interrupted another.
  - Cause: the frontend Dockerfile ran `npm install` without the lockfile. The image resolved an older `@tweenjs/tween.js` than the tested one, and `three-render-objects` calls `Tween.remove()` on it.
  - Fixed: the Dockerfile copies `package-lock.json` and runs `npm ci`.
- **3D lost the trace or selection** when the view was switched to 3D after the trace was set. Node objects are created lazily after the styling effect runs. Fixed by styling each object when it is created, with a regression test.
- **Hint text overlapped** the node-count chip. It is now truncated.

**Not verified**: the 3D view on a real GPU (headless Edge used SwiftShader). Other LLM providers' streaming behaviour; Groq, OpenAI, NVIDIA NIM and Ollama get the larger budget and the offline fallback but no `reasoning_effort`.

### 9. Phase 15: Live Log Console & Simulated Web Traffic (2026-12-14)
**Scope**: a live log console with status codes and colour-highlighted warnings, fed by richer simulated web traffic, entirely synthetic and generated inside SENTRIX.

**Deliverables**
- Backend `app/weblogs/`:
  - a seedable generator (baseline plus 7 patterns);
  - a hub (ring buffer, 250 ms ticks, fan-out, 60 s stats, throttled escalation into security events);
  - router: `GET /weblogs/stream` (NDJSON), plus status, scenarios, stats, recent, control, burst and clear.
- Detection: `RULE-007` Web Login Credential Stuffing and `RULE-008` Web Application Vulnerability Scanning. HTTP(S) telemetry no longer falls into the SSH brute-force and port-scan rules.
- Frontend `/logs` (**Live Log Console** in the sidebar): stream state pill, 9 KPIs, a per-second stacked status chart with tooltip and legend, top clients (FLAGGED) and top paths, the colour-coded console (filters, follow tail, pause with a new-line count, 600-row render cap), a detail panel, and traffic controls (baseline rate, per-pattern switch, intensity and burst).

**Automated tests**: backend `pytest` **76 passed** (13 new in `tests/test_weblogs.py`: reserved addresses, level and status consistency, every pattern classified, the credential-stuffing progression, rate scaling, hub fan-out, stats and escalation throttling, the control loop, outage clients not flagged, web rule matching). Frontend `vitest` **47 passed** (6 new in `tests/liveLogs.test.tsx`: encoding and combined log format, streaming with batches and clear, filters, pause/resume, detail with event link, generator control). `tsc` is clean.

**Live verification (http://localhost:8080)**
| Check | Result |
|---|---|
| Stream through nginx | Snapshot, then a batch every ~250 ms (not buffered) |
| 10 req/s baseline plus 3 patterns | 23.5 req/s measured, against 23.2 expected from the configured rates |
| Escalation | 14 events in ~12 s from 6 attacker addresses, `payload_json.source = web_access_log` |
| Incidents | *Web Application SQL Injection Attempt* (CRITICAL) and four *Web Login Credential Stuffing* (HIGH), opened automatically |
| Headless Edge (start, patterns, critical row detail, threats only, pause) | No page or console errors |

**Defects found and fixed during verification**: the Escalated KPI stayed at 0 under continuous traffic, because status only rode on idle heartbeats; it now comes from `/weblogs/stats`. Customers hit by the upstream outage showed as FLAGGED; only threat patterns flag clients now.

The generator was left **stopped** after verification.

---
### 10. Phase 16: Threat-Pattern Learning, Knowledge Deletion & Fallback Transparency (2026-12-14)
**Scope**: (a) explain why *Ask the graph* answered with the offline engine; (b) learn detection patterns from trained knowledge so the agents flag threats live and improve from analyst feedback; (c, d) delete knowledge, one document or all of it, from the database, embeddings, graph and index.

**Deliverables**
- (a) `graph_ask` retries a transient failure once (`answer_retry`) and reports `fallback_reason` (model inactive, rate-limited, timed out, skipped by the 60 s breaker); the answer card shows it. The configured OpenRouter free model is intermittently **rate-limited**, which caused the fallback.
- (b) `app/learning/` (extractor, validation, LLM pass, matcher, store, router), migration `0004_threat_patterns` (`threat_patterns`, `knowledge_documents.pattern_count`, `incidents.analyst_verdict`), the `LEARNING` training stage, web-log detection driven by learned patterns with a ground-truth coverage score, event-ingest annotation, `POST /incidents/{id}/verdict`, and learned context for the Triage and Investigation agents. UI: `/knowledge/detections`, the coverage strip and detection/ground-truth panels on `/logs`, and the verdict card on incidents.
- (c, d) `DELETE /knowledge?confirm=DELETE ALL` (admin) and a **Delete all** button with typed confirmation; per-card delete now also available to admins for seeded documents; deletion tombstones prevent re-seeding.

**Automated tests**: backend `pytest` **90 passed** (13 new in `tests/test_learning.py`; `test_weblogs.py` updated to learned detection; graph-ask retry test). Frontend `vitest` **51 passed** (3 new in `tests/learnedDetections.test.tsx`, plus a fallback-reason test; live-log tests updated). `tsc` clean.

**Live verification (http://localhost:8080)**
| Check | Result |
|---|---|
| Backfill at boot | 53 patterns learned for 9 previously trained documents |
| Live coverage, 5 attack patterns | 9/10 attackers caught, precision 100 %, 0 false alarms; SQLi, XSS and scanner caught on the 1st request, credential stuffing after 5 (threshold) |
| Learning closes a gap | Path traversal 0/27 detected → trained a 1-chunk playbook (6 s) → 27/27, caught on the 1st request; overall 10/10 attackers |
| Verdict loop | Confirm: confidence 60 % → 68 %; repeat: no change; flip to FP: 48 % and incident closed; flip back restores |
| Single delete | Document, chunk, embedding, entity, relation and 8 pattern rows → 0; index 40 → 39 chunks; its detections stop firing |
| Delete all (on a cloned database) | 9 docs, 39 chunks, 120 entities, 171 relations, 53 patterns → 0; index empty. Live data untouched |
| Re-seed after deleting a default (clone) | Skipped as deleted |
| Guard | `DELETE /knowledge` without `confirm=DELETE ALL` → 422 |
| Headless Edge (knowledge, delete-all dialog, detections, logs, incident) | No page errors |

**Defects found and fixed during verification**: failed-login threshold counted WAF 403s (XSS probes looked like logins), now `401/429` on login endpoints; a hot source's success-after-failures was not flagged; "rejected requests" thresholds and URL-encoded quoted literals were not learned; reference URLs in an uploaded paper were learned as IOCs (citation lines, URL-internal words and weak words such as "phishing" no longer count as IOC context).

**Not verified**: the LLM pattern pass end to end (the free model was rate-limited during training; the heuristic result was kept and `llm_error: RATE_LIMITED` recorded).

---
*Last Updated: 2026-12-14: Phase 16 Threat-Pattern Learning & Knowledge Deletion verified (previous: Phase 15 Live Log Console & Simulated Web Traffic).*
