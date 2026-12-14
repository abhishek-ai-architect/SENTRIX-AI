# SENTRIX AI — System Architecture & Technical Specification

## 1. Architecture Overview

SENTRIX AI is a production-grade, full-stack, AI-augmented Security Operations Center (SOC) platform. It provides real-time security event telemetry, rule- and heuristic-based threat detection, incident triage and investigation workflows orchestrated via LangGraph, graph-augmented knowledge retrieval (LightRAG architecture: chunk vectors + entity/relation knowledge graph), and an Apple-inspired dark graphite operations dashboard with sub-second WebSocket updates.

```
                              ┌──────────────────────────────────────────────┐
                              │            SENTRIX AI Client                 │
                              │ React 19 + TypeScript + Vite + HeroUI + ECharts│
                              └──────────────────────┬───────────────────────┘
                                                     │ HTTPS (REST) & WSS (Live Stream)
                                                     ▼
                              ┌──────────────────────────────────────────────┐
                              │           Reverse Proxy (Nginx)              │
                              │           Routes /api and /ws                │
                              └──────────────────────┬───────────────────────┘
                                                     │
                                                     ▼
┌────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                FastAPI Core Application Gateway                                │
│ ┌───────────────────────┐  ┌───────────────────────┐  ┌───────────────────────┐  ┌───────────┐ │
│ │ Auth & Session Engine │  │ Event Ingestion & Sim │  │ Incident & Triage API │  │ WebSocket │ │
│ │ (JWT / Argon2id)      │  │ (Rules & Heuristics)  │  │ (CRUD & Investigation)│  │ Hub & Out │ │
│ └───────────────────────┘  └───────────────────────┘  └───────────────────────┘  └─────┬─────┘ │
└──────────────────┬─────────────────────────┬───────────────────────────┬───────────────┼───────┘
                   │                         │                           │               │
                   ▼                         ▼                           ▼               ▼
      ┌─────────────────────────┐ ┌─────────────────────────┐ ┌────────────────────────┐│
      │ PostgreSQL 16 (Async)   │ │ Redis 7 Broker & Cache  │ │ FAISS Vector Store     ││
      │ Models, Incidents, Auth,│ │ Queue & Pub/Sub Fanout  │ │ Embeddings, Playbooks, ││
      │ Audit Logs, Documents   │ │ Live WebSocket Channels │ │ MITRE Knowledge Chunks ││
      └─────────────────────────┘ └───────────┬─────────────┘ └────────────────────────┘│
                                              │                                         │
                                              ▼                                         │
                               ┌─────────────────────────────┐                          │
                               │   Celery Workers & Beat     │                          │
                               │ - Simulated Attack Feeds    │                          │
                               │ - LangGraph AI Pipelines    │                          │
                               │ - Vector Ingestion & Index  │                          │
                               │ - Session & Cache Pruning   │                          │
                               └──────────────┬──────────────┘                          │
                                              │ (Publishes incident/agent events)       │
                                              └─────────────────────────────────────────┘
```

---

## 2. Repository & Folder Structure

```text
SENTRIX-AI/
├── .env.example
├── .gitignore
├── README.md
├── architecture.md
├── agents.md
├── DOCUMENT_OF_DONE.md
├── compose.yaml
├── skills/
│   ├── frontend-design/SKILL.md
│   ├── vercel-react-best-practices/SKILL.md
│   ├── vercel-composition-patterns/SKILL.md
│   ├── web-design-guidelines/SKILL.md
│   ├── heroui-react/SKILL.md
│   └── sentrix-soc-assistant/SKILL.md
├── backend/
│   ├── Dockerfile
│   ├── pyproject.toml
│   ├── alembic.ini
│   ├── alembic/
│   │   ├── env.py
│   │   ├── script.py.mako
│   │   └── versions/
│   ├── scripts/
│   │   ├── bootstrap_admin.py
│   │   ├── wait_for_db.py
│   │   └── seed_knowledge.py
│   ├── tests/
│   │   ├── test_auth.py
│   │   ├── test_events.py
│   │   ├── test_incidents.py
│   │   ├── test_rag.py
│   │   └── test_websocket.py
│   └── app/
│       ├── __init__.py
│       ├── main.py
│       ├── core/
│       │   ├── config.py
│       │   ├── security.py
│       │   ├── database.py
│       │   ├── logging.py
│       │   └── exceptions.py
│       ├── auth/
│       │   ├── router.py
│       │   ├── service.py
│       │   ├── dependencies.py
│       │   └── schemas.py
│       ├── events/
│       │   ├── router.py
│       │   ├── service.py
│       │   ├── simulator.py
│       │   └── schemas.py
│       ├── detection/
│       │   ├── engine.py
│       │   └── rules.py
│       ├── incidents/
│       │   ├── router.py
│       │   ├── service.py
│       │   └── schemas.py
│       ├── llm/                     # Multi-provider LLM gateway (LiteLLM)
│       │   ├── catalog.py           # Providers, models, cost (USD/1M) & capability tags
│       │   ├── crypto.py            # Fernet encryption + masking of provider API keys
│       │   ├── runtime.py           # Active-provider resolution, LiteLLM completion, circuit breaker
│       │   ├── service.py           # Save & Test, delete, live model catalog discovery
│       │   ├── router.py            # /api/v1/llm/* endpoints
│       │   └── schemas.py
│       ├── rag/                     # Knowledge ingestion & graph RAG (LightRAG architecture)
│       │   ├── parsers.py           # PDF (pypdf), DOCX (python-docx), TXT/MD, pasted text
│       │   ├── chunker.py           # Structure-aware token chunking, sentence-aligned overlap
│       │   ├── tokenizer.py         # tiktoken cl100k_base token counting (baked, offline)
│       │   ├── embeddings.py        # fastembed ONNX model (Granite R2) + hash fallback
│       │   ├── extraction.py        # Entity/relation extraction: LLM JSON + security heuristic
│       │   ├── pipeline.py          # Train/delete: chunk -> embed -> extract -> graph merge -> index
│       │   ├── index.py             # In-memory dual-level index, versioned snapshot, hot reload
│       │   └── retriever.py         # naive / local / global / hybrid / mix retrieval (RRF fusion)
│       ├── ai/
│       │   ├── llm_client.py        # Agent-facing facade: runtime -> LiteLLM -> heuristic fallback
│       │   ├── embeddings.py        # Compatibility alias -> app.rag.embeddings
│       │   ├── vector_store.py      # Compatibility facade -> app.rag.retriever (mix mode)
│       │   ├── prompts.py
│       │   └── workflows/
│       │       ├── state.py
│       │       ├── triage_agent.py
│       │       ├── investigation_agent.py
│       │       └── response_agent.py
│       ├── assistant/
│       │   ├── router.py
│       │   └── service.py
│       ├── knowledge/
│       │   ├── router.py
│       │   ├── service.py
│       │   └── default_docs.py
│       ├── agents/
│       │   ├── router.py
│       │   └── service.py
│       ├── reports/
│       │   ├── router.py
│       │   └── service.py
│       ├── realtime/
│       │   ├── connection_manager.py
│       │   ├── router.py
│       │   └── publisher.py
│       ├── workers/
│       │   ├── celery_app.py
│       │   └── tasks.py
│       └── models/
│           ├── base.py
│           ├── user.py
│           ├── session.py
│           ├── event.py
│           ├── incident.py
│           ├── agent_run.py
│           ├── knowledge.py
│           ├── chat.py
│           ├── report.py
│           └── audit.py
├── frontend/
│   ├── Dockerfile
│   ├── package.json
│   ├── tsconfig.json
│   ├── tsconfig.node.json
│   ├── vite.config.ts
│   ├── index.html
│   ├── tests/
│   │   └── setup.ts
│   ├── public/
│   └── src/
│       ├── main.tsx
│       ├── App.tsx
│       ├── app/
│       │   ├── router/
│       │   │   ├── index.tsx
│       │   │   ├── routes.ts
│       │   │   └── ProtectedRoute.tsx
│       │   ├── providers/
│       │   │   ├── AppProviders.tsx
│       │   │   ├── QueryProvider.tsx
│       │   │   └── ThemeProvider.tsx
│       │   └── layouts/
│       │       ├── AppShell.tsx
│       │       ├── AuthLayout.tsx
│       │       ├── Sidebar.tsx
│       │       └── Header.tsx
│       ├── components/
│       │   ├── ui/
│       │   │   ├── PremiumButton.tsx
│       │   │   ├── PremiumCard.tsx
│       │   │   ├── PremiumModal.tsx
│       │   │   ├── ConfirmDialog.tsx
│       │   │   ├── StatusBadge.tsx
│       │   │   ├── SeverityBadge.tsx
│       │   │   ├── SearchInput.tsx
│       │   │   ├── SkeletonLoader.tsx
│       │   │   ├── EmptyState.tsx
│       │   │   ├── ErrorState.tsx
│       │   │   └── LiveIndicator.tsx
│       │   ├── navigation/
│       │   │   └── Breadcrumbs.tsx
│       │   ├── tables/
│       │   │   ├── DataTable.tsx
│       │   │   └── DataPagination.tsx
│       │   ├── charts/
│       │   │   ├── SeverityDistributionChart.tsx
│       │   │   ├── DetectionTrendChart.tsx
│       │   │   └── AttackCategoryChart.tsx
│       │   └── feedback/
│       │       └── ToastContainer.tsx
│       ├── features/
│       │   ├── auth/
│       │   │   ├── LoginPage.tsx
│       │   │   ├── ForgotPasswordPage.tsx
│       │   │   └── useAuth.ts
│       │   ├── dashboard/
│       │   │   └── DashboardPage.tsx
│       │   ├── simulator/
│       │   │   └── SimulatorPage.tsx
│       │   ├── events/
│       │   │   ├── EventsPage.tsx
│       │   │   └── EventDetailPage.tsx
│       │   ├── incidents/
│       │   │   ├── IncidentsPage.tsx
│       │   │   ├── IncidentDetailPage.tsx
│       │   │   └── InvestigationPage.tsx
│       │   ├── assistant/
│       │   │   └── AssistantPage.tsx
│       │   ├── knowledge/
│       │   │   ├── KnowledgePage.tsx
│       │   │   └── KnowledgeDetailPage.tsx
│       │   ├── agents/
│       │   │   ├── AgentsPage.tsx
│       │   │   └── AgentRunDetailPage.tsx
│       │   ├── reports/
│       │   │   ├── ReportsPage.tsx
│       │   │   └── ReportDetailPage.tsx
│       │   └── settings/
│       │       ├── SettingsLayout.tsx
│       │       ├── AiModelSettingsPage.tsx
│       │       ├── SecuritySettingsPage.tsx
│       │       ├── ProfileSettingsPage.tsx
│       │       └── AppearanceSettingsPage.tsx
│       ├── services/
│       │   ├── api/
│       │   │   └── apiClient.ts
│       │   └── websocket/
│       │       └── websocketManager.ts
│       ├── stores/
│       │   ├── authStore.ts
│       │   ├── uiStore.ts
│       │   ├── notificationStore.ts
│       │   └── liveStreamStore.ts
│       ├── types/
│       │   └── index.ts
│       └── styles/
│           └── globals.css
└── reverse_proxy/
    ├── Dockerfile
    └── nginx.conf
```

---

## 3. Service Dependency Diagram

```text
[ reverse_proxy (port 80/443) ]
       │
       ├─── /api/* ───> [ backend (port 8000) ]
       ├─── /ws    ───> [ backend (port 8000) ]
       └─── /*     ───> [ frontend (port 80/static) ]

[ backend ]
       ├─── depends_on: [ postgres (ready), redis (ready) ]
       └─── shares volumes with worker: /app/data/faiss

[ celery_worker ] & [ celery_beat ]
       ├─── depends_on: [ postgres (ready), redis (ready), backend (ready) ]
       └─── shares volumes with backend: /app/data/faiss

[ migrate ] (One-shot Job)
       └─── runs: alembic upgrade head -> exits 0

[ bootstrap_admin ] (One-shot Job)
       └─── runs: python scripts/bootstrap_admin.py -> exits 0
```

---

## 4. Database Entity Plan

### 1. `users`
- `id` (UUID PK)
- `username` (VARCHAR(64) UNIQUE NOT NULL)
- `email` (VARCHAR(255) UNIQUE NOT NULL)
- `hashed_password` (VARCHAR(255) NOT NULL, Argon2id)
- `role` (ENUM: `admin`, `analyst`, `auditor` NOT NULL DEFAULT `analyst`)
- `is_active` (BOOLEAN DEFAULT TRUE)
- `require_password_change` (BOOLEAN DEFAULT FALSE)
- `created_at`, `updated_at` (TIMESTAMPTZ)

### 2. `refresh_sessions`
- `id` (UUID PK)
- `user_id` (UUID FK -> users.id CASCADE)
- `token_hash` (VARCHAR(128) NOT NULL UNIQUE)
- `ip_address` (VARCHAR(45))
- `user_agent` (VARCHAR(512))
- `is_persistent` (BOOLEAN DEFAULT FALSE)
- `expires_at` (TIMESTAMPTZ NOT NULL)
- `revoked_at` (TIMESTAMPTZ NULL)
- `created_at` (TIMESTAMPTZ)

### 3. `security_events`
- `id` (VARCHAR(36) PK)
- `timestamp` (TIMESTAMPTZ NOT NULL)
- `event_type` (VARCHAR(64) NOT NULL: `AUTH_FAILURE`, `PORT_SCAN`, `MALWARE_BEACON`, `SQL_INJECTION`, `PRIVILEGE_ESCALATION`, `DATA_EXFILTRATION`, `BRUTE_FORCE`)
- `source_ip` (VARCHAR(45) NOT NULL)
- `destination_ip` (VARCHAR(45) NOT NULL)
- `protocol` (VARCHAR(16) NOT NULL: `TCP`, `UDP`, `HTTP`, `HTTPS`, `DNS`, `SSH`)
- `port` (INTEGER NULL)
- `severity` (ENUM: `CRITICAL`, `HIGH`, `MEDIUM`, `LOW`, `INFO`)
- `mitre_technique_id` (VARCHAR(32) NULL, e.g., `T1110`, `T1059`)
- `signature_name` (VARCHAR(128) NOT NULL)
- `payload_json` (JSONB NOT NULL DEFAULT '{}')
- `is_simulated` (BOOLEAN NOT NULL DEFAULT TRUE)
- `created_at` (TIMESTAMPTZ)

### 4. `incidents`
- `id` (VARCHAR(32) PK, e.g. `INC-2026-0001`)
- `title` (VARCHAR(255) NOT NULL)
- `description` (TEXT NOT NULL)
- `severity` (ENUM: `CRITICAL`, `HIGH`, `MEDIUM`, `LOW`, `INFO`)
- `status` (ENUM: `NEW`, `TRIAGED`, `INVESTIGATING`, `CONTAINED`, `RESOLVED`, `CLOSED`)
- `attack_category` (VARCHAR(64) NOT NULL: `CREDENTIAL_ACCESS`, `EXECUTION`, `PERSISTENCE`, `EXFILTRATION`, etc.)
- `mitre_technique` (VARCHAR(64) NULL)
- `source_ip` (VARCHAR(45) NULL)
- `destination_ip` (VARCHAR(45) NULL)
- `event_count` (INTEGER NOT NULL DEFAULT 1)
- `assigned_to_id` (UUID NULL FK -> users.id)
- `triage_summary` (TEXT NULL)
- `investigation_notes` (TEXT NULL)
- `hypotheses_json` (JSONB NULL)
- `response_recommendations` (JSONB NULL)
- `human_approved` (BOOLEAN NOT NULL DEFAULT FALSE)
- `approved_by_id` (UUID NULL FK -> users.id)
- `created_at`, `updated_at` (TIMESTAMPTZ)

### 5. `incident_events` (Many-to-Many Bridge)
- `incident_id` (VARCHAR(32) FK -> incidents.id CASCADE)
- `event_id` (VARCHAR(36) FK -> security_events.id CASCADE)
- PRIMARY KEY (`incident_id`, `event_id`)

### 6. `agent_runs`
- `id` (VARCHAR(36) PK)
- `incident_id` (VARCHAR(32) NULL FK -> incidents.id ON DELETE SET NULL)
- `agent_type` (VARCHAR(64) NOT NULL: `TRIAGE`, `INVESTIGATION`, `RESPONSE_RECOMMENDATION`)
- `status` (VARCHAR(32) NOT NULL: `PENDING`, `RUNNING`, `COMPLETED`, `FAILED`)
- `model_used` (VARCHAR(64) NOT NULL)
- `input_state` (JSONB NOT NULL)
- `output_state` (JSONB NULL)
- `tool_calls` (JSONB NULL)
- `error_message` (TEXT NULL)
- `execution_time_ms` (INTEGER NULL)
- `created_at`, `completed_at` (TIMESTAMPTZ)

### 7. `knowledge_documents`
- `id` (VARCHAR(36) PK)
- `title` (VARCHAR(255) NOT NULL)
- `category` (VARCHAR(64) NOT NULL: `MITRE_TECHNIQUE`, `DEFENSIVE_PLAYBOOK`, `THREAT_INTEL`, `THREAT_RESEARCH`, `FINDINGS`, `INCIDENT_POLICY`)
- `version` (VARCHAR(32) NOT NULL DEFAULT '1.0.0')
- `source_reference` (VARCHAR(255) NULL)
- `content` (TEXT NOT NULL)
- `chunk_count` (INTEGER NOT NULL DEFAULT 0)
- `faiss_index_version` (VARCHAR(64) NOT NULL DEFAULT 'v1'): RAG index snapshot version the document was published in
- `is_active` (BOOLEAN DEFAULT TRUE)
- Ingestion (migration `0003_rag_pipeline`): `source_type` (`SEEDED`|`TEXT`|`PDF`|`DOCX`|`TXT`|`MARKDOWN`), `original_filename`, `mime_type`, `file_size_bytes`, `page_count`, `char_count`, `token_count`, `content_hash` (SHA-256, duplicate detection), `uploaded_by`
- Training status: `status` (`DRAFT`|`QUEUED`|`PROCESSING`|`INDEXED`|`FAILED`, indexed), `is_embedded` (BOOLEAN), `training_stage` (`CHUNKING`|`EMBEDDING`|`EXTRACTING`|`GRAPH`|`INDEXING`|`INDEXED`|`FAILED`), `training_progress` (0-100), `training_error`, `training_started_at`, `trained_at`, `embedding_model`, `extraction_method`, `entity_count`, `relation_count`
- `created_at`, `updated_at` (TIMESTAMPTZ)

### 8. `chat_sessions` & `chat_messages`
- `chat_sessions`: `id` (UUID PK), `user_id` (UUID FK -> users.id), `title` (VARCHAR(255)), `created_at`, `updated_at`
- `chat_messages`: `id` (UUID PK), `session_id` (UUID FK -> chat_sessions.id), `role` (`user`, `assistant`, `system`), `content` (TEXT), `citations` (JSONB), `model` (VARCHAR(64)), `created_at`

### 9. `reports`
- `id` (VARCHAR(36) PK)
- `title` (VARCHAR(255) NOT NULL)
- `report_type` (VARCHAR(64) NOT NULL: `INCIDENT_SUMMARY`, `EXECUTIVE_BRIEF`, `THREAT_ANALYSIS`)
- `incident_id` (VARCHAR(32) NULL FK -> incidents.id)
- `markdown_content` (TEXT NOT NULL)
- `metadata_json` (JSONB NULL)
- `created_by_id` (UUID FK -> users.id)
- `created_at` (TIMESTAMPTZ)

### 10. `audit_logs`
- `id` (BIGSERIAL PK)
- `timestamp` (TIMESTAMPTZ NOT NULL DEFAULT NOW())
- `user_id` (UUID NULL)
- `action` (VARCHAR(64) NOT NULL)
- `resource_type` (VARCHAR(64) NOT NULL)
- `resource_id` (VARCHAR(64) NOT NULL)
- `details` (JSONB NOT NULL DEFAULT '{}')

### 11. `llm_provider_configs` (migration `0002_llm_provider_configs`)
- `provider` (VARCHAR(32) PK): `mock` | `openrouter` | `groq` | `openai` | `nvidia_nim` | `ollama`
- `model` (VARCHAR(255) NOT NULL)
- `api_key_encrypted` (TEXT NULL): Fernet ciphertext, never returned by the API
- `api_key_masked` (VARCHAR(64) NULL): display form such as `sk-or-••••••••a1b2`
- `base_url` (VARCHAR(512) NULL): only for self-hosted providers (Ollama)
- `is_active` (BOOLEAN NOT NULL DEFAULT FALSE): partial unique index `uq_llm_provider_configs_single_active` allows one active row
- `status` (VARCHAR(16)): `CONFIGURED` | `FAILED` | `UNTESTED`
- `last_tested_at` (TIMESTAMPTZ NULL), `last_test_latency_ms` (INT NULL), `last_error` (TEXT NULL)
- `updated_by` (UUID NULL), `created_at`, `updated_at` (TIMESTAMPTZ)

### 12. `knowledge_chunks` (migration `0003_rag_pipeline`)
- `id` (VARCHAR(64) PK, `chunk-<md5(doc:order:content)>`), `document_id` (FK -> `knowledge_documents.id` ON DELETE CASCADE, indexed)
- `chunk_order` (INT), `content` (TEXT), `heading` (VARCHAR(255) NULL: section path such as `Report > Mitigations`), `token_count` (INT)
- `embedding` (BYTEA: raw float32 vector), `embedding_model` (VARCHAR(128)), `created_at`

### 13. `knowledge_entities` (graph nodes)
- `id` (VARCHAR(64) PK, `ent-<md5(normalized name)>`), `name`, `entity_type` (THREAT_ACTOR, MALWARE, TOOL, TECHNIQUE, TACTIC, ATTACK_PATTERN, VULNERABILITY, INDICATOR, PROTOCOL, MITIGATION, ASSET, ORGANIZATION, FRAMEWORK, SOFTWARE, CONCEPT)
- `description` (merged from fragments), `fragments` (JSONB `[{d: doc, c: chunk, t: text, y: type}]`), `document_ids` (JSONB, GIN index), `source_chunk_ids` (JSONB)
- `embedding` (BYTEA), `embedding_model`, `updated_at`

### 14. `knowledge_relations` (graph edges, undirected)
- `id` (VARCHAR(64) PK, `rel-<md5(sorted pair)>`), `src_entity_id`, `tgt_entity_id` (indexed), `src_name`, `tgt_name`
- `keywords` (high-level themes), `description`, `weight` (sum of fragment strengths), `fragments` (JSONB), `document_ids` (JSONB, GIN), `source_chunk_ids` (JSONB)
- `embedding` (BYTEA), `embedding_model`, `updated_at`

---

## 5. React Route Map

| Path | Layout | Page Component | Purpose |
|---|---|---|---|
| `/login` | `AuthLayout` | `LoginPage` | Authentication with Remember Me |
| `/forgot-password` | `AuthLayout` | `ForgotPasswordPage` | Account recovery request |
| `/dashboard` | `AppShell` | `DashboardPage` | Real-time SOC overview & telemetry |
| `/simulator` | `AppShell` | `SimulatorPage` | Attack simulation scenario studio |
| `/events` | `AppShell` | `EventsPage` | Filterable security event stream |
| `/events/:eventId` | `AppShell` | `EventDetailPage` | Raw event payload & rule match details |
| `/incidents` | `AppShell` | `IncidentsPage` | Incident registry & status management |
| `/incidents/:incidentId` | `AppShell` | `IncidentDetailPage` | Incident overview, timeline, actions |
| `/incidents/:incidentId/investigation` | `AppShell` | `InvestigationPage` | LangGraph multi-agent investigation & RAG |
| `/assistant` | `AppShell` | `AssistantPage` | Interactive SOC AI Chat |
| `/assistant/:sessionId` | `AppShell` | `AssistantPage` | Specific chat session |
| `/knowledge` | `AppShell` | `KnowledgePage` | Knowledge upload (PDF/DOCX/TXT/MD/paste) with live progress, train-or-draft decision, training status, pipeline stats, retrieval playground |
| `/knowledge/graph?doc=&focus=&depth=` | `AppShell` | `KnowledgeGraphPage` | Interactive knowledge-graph explorer (2D canvas / 3D WebGL): force, clustered and circular layouts with a physics panel, entity-type legend filters, search, 1-2 hop neighbourhood focus, "Show all nodes" / Esc reset, entity & relationship inspector with source evidence, **Ask the graph** with a live agent trace, accessible table view, PNG export, full screen |
| `/knowledge/:documentId` | `AppShell` | `KnowledgeDetailPage` | Pipeline stage stepper, metadata, extracted text, chunks, knowledge graph (entities & relationships), train/retrain |
| `/agents` | `AppShell` | `AgentsPage` | LangGraph agent run inspector |
| `/agents/:runId` | `AppShell` | `AgentRunDetailPage` | Agent execution steps, inputs/outputs |
| `/reports` | `AppShell` | `ReportsPage` | Incident & executive reports |
| `/reports/:reportId` | `AppShell` | `ReportDetailPage` | Report markdown preview & export |
| `/settings` | `AppShell` | `SettingsLayout` -> `AiModelSettingsPage` | Multi-provider LLM configuration: provider picker, cost/capability model browser, live catalog, masked API key, Save & Test |
| `/settings/security` | `AppShell` | `SecuritySettingsPage` | Session, MFA, and API token policies |
| `/settings/profile` | `AppShell` | `ProfileSettingsPage` | User preferences & password change |
| `/settings/appearance` | `AppShell` | `AppearanceSettingsPage` | Theme & accessibility preferences |
| `/403` | `AppShell` | `ForbiddenPage` | Access denied state |
| `*` | `AppShell` | `NotFoundPage` | 404 fallback |

---

## 6. Design System Specification

- **Dark Graphite Default Surface Scale**:
  - `bg-background`: `#090A0F` (Base backdrop)
  - `bg-surface-elevated`: `#11141D` (Sidebar and app header)
  - `bg-card`: `#161A24` (Primary cards, tables, panels)
  - `bg-surface-subtle`: `#1E2330` (Nested badges, code containers, active tabs)
  - `border-subtle`: `rgba(255, 255, 255, 0.08)` (Subtle dividers)
  - `border-active`: `rgba(99, 102, 241, 0.4)` (Focused / active element rings)
- **Light Theme Surface Scale**:
  - `bg-background`: `#F8FAFC`
  - `bg-surface-elevated`: `#FFFFFF`
  - `bg-card`: `#FFFFFF`
  - `bg-surface-subtle`: `#F1F5F9`
  - `border-subtle`: `rgba(0, 0, 0, 0.08)`
- **Typography**: Inter / system-ui, high readability, tracking `-0.015em` on headings.
- **Micro-Interactions**: Spring motions (damping: 24, stiffness: 280), smooth height expansion, shimmer skeletons.
- **Zero Emoji Rule**: Lucide React SVG icons strictly across all views.

---

## 7. WebSocket Event Contract

- **Endpoint**: `/api/v1/ws`
- **Initial Connection Handshake**:
  - Authenticated via session cookie or token query parameter.
  - Server transmits:
    ```json
    {
      "type": "CONNECTION_ESTABLISHED",
      "connection_id": "conn_98a72b",
      "server_time": "2026-11-14T17:38:00Z",
      "subscriptions": ["dashboard", "incidents", "events", "agents"]
    }
    ```
- **Client Heartbeat**:
  - Client sends every 25 seconds: `{"type": "PING", "timestamp": 1731605880000}`
  - Server replies: `{"type": "PONG", "timestamp": 1731605880005}`
- **Server Stream Messages**:
  1. `SECURITY_EVENT_INGESTED`:
     ```json
     {
       "type": "SECURITY_EVENT_INGESTED",
       "event_id": "evt_48102a",
       "timestamp": "2026-11-14T17:38:01Z",
       "severity": "CRITICAL",
       "signature": "SSH Brute Force",
       "source_ip": "198.51.100.42",
       "destination_ip": "10.0.1.15"
     }
     ```
  2. `INCIDENT_CREATED` / `INCIDENT_UPDATED`:
     ```json
     {
       "type": "INCIDENT_UPDATED",
       "incident_id": "INC-2026-0001",
       "title": "Credential Access via SSH Brute Force",
       "severity": "CRITICAL",
       "status": "INVESTIGATING",
       "event_count": 18,
       "version": 4
     }
     ```
  3. `AGENT_EXECUTION_STEP`:
     ```json
     {
       "type": "AGENT_EXECUTION_STEP",
       "run_id": "run_0192a",
       "incident_id": "INC-2026-0001",
       "agent": "InvestigationAgent",
       "step": "RETRIEVING_PLAYBOOK_RAG",
       "status": "RUNNING",
       "message": "Matched 3 MITRE technique playbooks for T1110"
     }
     ```
  4. `SIMULATOR_STATUS`:
     ```json
     {
       "type": "SIMULATOR_STATUS",
       "scenario": "RANSOMWARE_OUTBREAK",
       "active": true,
       "rate_per_sec": 4,
       "events_generated": 142
     }
     ```

---

## 8. Authentication & Session Lifecycle

```text
[ Browser ]                                              [ FastAPI Auth Service ]
     │                                                               │
     ├─── 1. POST /api/v1/auth/login (username, pass, remember_me) ─>│
     │                                                               ├── Verify Argon2id hash
     │                                                               ├── Create RefreshSession in DB
     │                                                               ├── Generate AccessToken (JWT, 15m)
     │                                                               ├── Generate RefreshToken (UUID, 7-30d)
     │<── 2. 200 OK + Set-Cookie (HttpOnly refresh_token) ───────────┤
     │       + JSON payload { access_token, user_profile }           │
     │                                                               │
     │ (15 minutes pass / Access token expires)                      │
     │                                                               │
     ├─── 3. POST /api/v1/auth/refresh (Cookie: refresh_token) ─────>│
     │                                                               ├── Validate Session & Expiry in DB
     │                                                               ├── Detect Reuse / Revocation
     │                                                               ├── Rotate RefreshToken in DB
     │<── 4. 200 OK + Set-Cookie (Rotated refresh_token) ────────────┤
     │       + JSON payload { access_token }                         │
     │                                                               │
     │ (User clicks Logout)                                          │
     │                                                               │
     ├─── 5. POST /api/v1/auth/logout ──────────────────────────────>│
     │                                                               ├── Revoke session in DB
     │<── 6. 200 OK + Clear-Cookie (refresh_token) ──────────────────┤
     │                                                               │
```

---

## 9. LLM Provider Gateway (LiteLLM)

SENTRIX AI routes all agent and assistant inference through **LiteLLM** (in-process SDK, `litellm.acompletion`).
LiteLLM was chosen over alternatives such as a LiteLLM Proxy container, Portkey or a hosted OpenRouter-only setup because it:
- is already an in-process dependency (no extra service to deploy or secure),
- supports every required provider natively with a single OpenAI-shaped API (`groq/`, `openrouter/`, `openai/`, `nvidia_nim/`, `ollama_chat/`),
- normalises errors (`AuthenticationError`, `RateLimitError`, ...) and drops unsupported params (`litellm.drop_params = True`).

### 9.1 Runtime Resolution
```
LLMClient.generate_response()
   └─ resolve_runtime_config()              (cached 15s per process)
        1. llm_provider_configs WHERE is_active      -> source "database"  (Settings UI)
        2. AI_PROVIDER / AI_MODEL / <PROVIDER>_API_KEY -> source "environment"
        3. Offline heuristic engine ("mock")          -> source "default"
   └─ circuit breaker open?  -> heuristic engine (no network wait)
   └─ litellm.acompletion(model="<prefix>/<model_id>", api_key, timeout=httpx.Timeout(60, connect=6),
                          response_format=json_object when the model supports it, num_retries=0)
        on response_format rejection -> retry once without it
        JSON tasks -> extract first JSON object (tolerates ```json fences and <think> blocks)
        on LLMCallError -> trip breaker (CONNECTION/AUTHENTICATION/TIMEOUT/MODEL_NOT_FOUND, 60s) -> heuristic engine
```
The agent run `model_used` and chat message `model` record the provider-qualified label (for example `groq/openai/gpt-oss-120b`).

### 9.2 API (`/api/v1/llm`)
| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | `/llm/providers` | any user | Catalog (models, cost per 1M tokens, context, capabilities, recommended), stored config status, masked key, active runtime |
| POST | `/llm/providers/{id}/save-test` | admin | Body `{model, api_key?, base_url?, activate}`. Sends a probe completion; **persists the config (key encrypted) and activates it only if the probe succeeds**. Returns `{success, status, message, error_kind, latency_ms, response_preview, api_key_masked, is_active}` |
| DELETE | `/llm/providers/{id}` | admin | Remove stored config and encrypted key |
| POST | `/llm/providers/{id}/models/live` | admin | Pull the provider's live model list (OpenRouter includes live pricing; NVIDIA and OpenRouter need no key; Groq and OpenAI need one) |

### 9.3 Security Controls
- API keys are encrypted with Fernet (key derived via SHA-256 from `LLM_ENCRYPTION_KEY`, falling back to `JWT_SECRET_KEY`), never logged, and never returned. Only the masked form is shown.
- Blank `api_key` on Save & Test reuses the stored key, so the UI never needs to read back secrets.
- Provider errors are sanitised (stored key and any `sk-` / `gsk_` / `nvapi-` token patterns are redacted) and truncated.
- `base_url` is accepted only for self-hosted providers and must be absolute `http(s)`. Cloud providers always use LiteLLM's official endpoints, so a key cannot be redirected to an attacker-controlled host.
- Every Save & Test and delete writes an `audit_logs` row (`LLM_PROVIDER_SAVE_TEST`, `LLM_PROVIDER_DELETED`) containing only the masked key.
- The reverse proxy allows 300s reads on `/api/` so multi-agent LLM runs do not hit the 60s nginx default.

### 9.4 Adding a Provider or Model
Append a `ProviderSpec` / `ModelSpec` in `backend/app/llm/catalog.py` (see `skills/sentrix-llm-providers/SKILL.md`). The UI, API and runtime pick it up automatically.

---

## 10. Knowledge Ingestion & Graph RAG Pipeline (LightRAG architecture)

The knowledge base follows the [LightRAG](https://github.com/HKUDS/LightRAG) design (graph-based text indexing + dual-level retrieval), implemented natively on the platform's Postgres, Celery and LLM gateway instead of LightRAG's own storage backends, so training status, audit, multi-container index sharing and the offline fallback stay first-class.

```text
Upload (PDF / DOCX / TXT / MD / pasted text)            POST /knowledge/upload
   └─ parse + normalize + SHA-256 dedupe -> knowledge_documents (status DRAFT)
         │  user chooses:  [Keep as draft] -> stop (nothing chunked or embedded)
         ▼                 [Start training] -> POST /knowledge/{id}/train (status QUEUED)
Celery worker  train_knowledge_document_task  (in-process fallback if the broker is down)
   1. CHUNKING    structure-aware token chunks (800 tok, 120 tok sentence-aligned overlap)
   2. EMBEDDING   fastembed ONNX: ibm-granite/granite-embedding-small-english-r2 (384-d, 8192 ctx)
   3. EXTRACTING  per-chunk entities + relationships: active LLM (JSON) ∪ security heuristic
   4. GRAPH       pg_advisory_xact_lock -> strip old contribution -> upsert chunks, merge nodes/edges
                  (dedupe by normalized name, fragment-merged descriptions) -> embed nodes & edges
   5. INDEXING    rebuild in-memory dual-level index from Postgres -> atomic snapshot publish
   -> status INDEXED (progress 100) | FAILED (training_error)
Retrieval (agents, assistant, POST /knowledge/retrieve)
   naive  : chunk vectors          local : entities -> 1-hop relations -> source chunks
   global : relations -> endpoints -> chunks        hybrid : local + global
   mix    : hybrid + naive, fused with Reciprocal Rank Fusion (default for agents)
```

### 10.1 Design decisions
- **Embedding model**: `ibm-granite/granite-embedding-small-english-r2` (Apache-2.0, 47M params, 384-d, 8192-token window) via fastembed/ONNX Runtime — no torch, ~8 ms/chunk on CPU, baked into the image at build time (runtime is fully offline). Benchmarked against `BAAI/bge-small-en-v1.5` and `snowflake-arctic-embed-s` on security queries (all ranked correctly); Granite was chosen for its long context, which lets 800-token chunks embed without truncation (bge/arctic truncate at 512). Change with `EMBEDDING_MODEL`; vectors are tagged per model, so a model change triggers retraining instead of mixing vector spaces.
- **Chunking**: headings -> paragraphs -> sentences -> hard token windows (last resort). Small adjacent sections are packed; a section that does not fit starts a new chunk; overlap is whole trailing sentences (never mid-sentence). Each chunk is embedded with a contextual header (`title — section path`).
- **Extraction**: LightRAG-style JSON extraction prompt over 15 security entity types when a provider is active (`RAG_LLM_EXTRACTION=true`, max `RAG_EXTRACTION_MAX_CHUNKS_LLM` chunks, `RAG_EXTRACTION_CONCURRENCY` parallel calls, shared circuit breaker). Exact identifiers (CVE, ATT&CK IDs, IOCs, actors, malware, tools) from the deterministic extractor are always merged in. Offline/failed chunks use the heuristic only. Seeds never call an LLM.
- **Storage**: Postgres is the source of truth (vectors as BYTEA). Each process holds an exact in-memory index (normalized float32 matrices; one mat-vec per query, ~10 ms end to end). The writer publishes `rag_index.npz` + `rag_meta.json` atomically and bumps `rag_index.version` on the shared `faiss_data` volume; readers hot-reload on version change, so the API serves a document seconds after the worker trains it.
- **Concurrency & idempotency**: graph merges serialize on a Postgres advisory lock; index rebuilds serialize on a cross-container `flock`; documents mid-publish (stage `INDEXING`) are included in every rebuild. Retraining replaces a document's previous contribution (counts stay stable); deleting strips its fragments and removes orphaned nodes/edges.
- **Limits & validation**: 20 MB upload (`RAG_MAX_UPLOAD_MB`, nginx `client_max_body_size 25m`), magic-byte checks, legacy `.doc` rejected with guidance, scanned PDFs without a text layer rejected (OCR not included), 400k-token document cap, duplicate content -> 409.

### 10.2 API (`/api/v1/knowledge`)
| Method & path | Access | Purpose |
|---|---|---|
| `GET /knowledge?category=&status=` | authenticated | Document summaries with training status (no full text) |
| `GET /knowledge/stats` | authenticated | Counts by status, chunks/entities/relations, embedding model, index version |
| `POST /knowledge/upload` (multipart: `file` **or** `text`, `title`, `category`, `source_reference`) | analyst/admin | Parse and save as `DRAFT` (201) |
| `POST /knowledge/{id}/train` | analyst/admin | Queue training (202); 409 while already training |
| `GET /knowledge/{id}` / `/chunks` / `/graph` | authenticated | Full text + status / chunks / entities & relationships |
| `POST /knowledge/retrieve` | authenticated | Chunks + entities + relationships for a query and mode |
| `POST /knowledge/query` | authenticated | Backward-compatible chunk-only search |
| `DELETE /knowledge/{id}` | admin or uploader | Remove document, chunks, embeddings and graph contribution (204) |
| `GET /knowledge/graph/explore?document_id=&types=&q=&limit=&focus=&depth=` | authenticated | Explorer subgraph served from the in-memory index: optional document and entity-type (CSV) filters, name/description search plus 1-hop context (`matched` flags hits), or the 1-2 hop neighbourhood of `focus`; nodes ranked by degree and capped at `limit` (10-600) with `truncated`, `total_nodes`/`total_edges` and pre-filter `type_counts`; 404 for an unknown focus |
| `GET /knowledge/graph/entity/{entity_id}` | authenticated | Entity detail: description, neighbours with relation keywords and weight, up to 6 source-chunk excerpts, source documents; 404 if unknown |
| `POST /knowledge/graph/ask` `{query, mode}` | authenticated | Streams NDJSON (`application/x-ndjson`, `X-Accel-Buffering: no`): the real retrieval trace (`start`, `keywords`, `entities`, `relations`, `subgraph`, `chunks`), then a grounded answer (`answer_start`, `answer_thinking`*, `answer_delta`*, `answer_done` with citations, `done`); `error` on failure. Query 2-500 chars; mode `naive`/`local`/`global`/`hybrid`/`mix` |

Uploads, training requests and deletions are written to `audit_logs` (`KNOWLEDGE_DOCUMENT_UPLOADED`, `KNOWLEDGE_TRAINING_REQUESTED`, `KNOWLEDGE_DOCUMENT_DELETED`).

### 10.3 Knowledge Graph Explorer (`/knowledge/graph`)

The explorer reads only the published retrieval index (`app/knowledge/graph_explorer.py`), so it shows exactly what agents retrieve from and needs no database query (7-27 ms for the full graph). The UI lives in `frontend/src/features/knowledge/graph/`.

**Renderers.** The same data model (`graphModel.ts`) drives two canvases behind one imperative handle (`zoomBy`, `fit`, `relayout`, `exportPng`):
- **2D** (default): `react-force-graph-2d`, a canvas renderer on `d3-force`.
- **3D**: `react-force-graph-3d` (three.js) with lit spheres, camera-facing `three-spritetext` labels, orbit/zoom/pan and fly-to on click. It is lazy-loaded (~1.4 MB chunk) and the choice is remembered in `localStorage` (`sentrix_graph_dimension`).

**Encoding.** Colour encodes three entity groups: Adversary & attack (orange `#e76624`), Exposure & observables (blue `#338ced`) and Defense & context (aqua `#00a888`). These are validated dark-mode categorical slots. A node-link graph puts every pair of colours next to each other, and an eight-colour palette fails all-pairs colour-vision-deficiency separation, so the specific entity type is encoded by a **shape icon** (circle, square, diamond, triangle, hexagon, star, shield) drawn in dark ink inside each node. Node radius grows with sqrt(degree), edge width with log(weight). Relations are undirected (LightRAG sorts and merges each pair), so edges have no arrowheads.

**Labels.**
- Names sit in pills below the nodes, drawn after all nodes so nothing covers them.
- Collision culling keeps labels from overlapping: highlighted nodes win, then the most connected, and zooming in reveals more (`labelBudget`).
- Relationship captions (first keyword, UPPER_SNAKE) run along edges and are culled the same way. They show for hovered or selected edges, and for all edges once zoomed in (switchable).

**Physics and layouts** (`graphPhysics.ts`, `PhysicsPanel`):
- Force layout: charge, link distance (plus node radii), collision and centre pull. Repulsion, link length and centre pull have sliders.
- Clustered layout pulls each group toward its own anchor; circular places one ring ordered by group, then by connections.
- **Freeze** fixes every node; dragging a node pins it (dashed ring); **Re-layout** unpins and reheats; **Reset to defaults**.
- Filter changes keep surviving nodes' positions and pins, so changes animate instead of re-scattering.

**Navigation.**
- Hovering highlights a node's neighbourhood. Clicking selects it into the inspector and zooms to it and its neighbours; right-click focuses its 1-2 hop neighbourhood.
- **Show all nodes** clears focus, filters and selection in one step. Esc steps back: physics panel, then selection, then query trace, then focus, then filters.
- Search, the document filter, type toggles (click a group heading to solo it), the 50-600 node cap, URL-addressable state (`doc`, `focus`, `depth`), and links from the Knowledge Base header and each trained document's detail page ("View in graph").
- The explorer query refetches every 15 s and on window focus; structural sharing keeps an unchanged graph from re-laying out, so newly trained documents appear without a reload.
- A `GraphErrorBoundary` keeps any renderer failure inside the canvas, with a **Reload graph** action.

**Ask the graph (live agent trace).** An ask bar on the canvas sends the question to `POST /knowledge/graph/ask` (`app/knowledge/graph_ask.py`), which runs the same `retrieve(query, mode)` the agents use, then streams a grounded answer.
- **Trace content.** Every event is real retrieval output (`app/rag/retriever.py`):
  - Entities carry how they were found: `exact` identifier, `semantic` similarity, or reached via a `relation`.
  - Relations carry `via`: a `neighbour` expansion of a matched entity, or a `semantic` theme match.
  - Chunks list the retrieved entities they mention.
- **Replay.** Retrieval takes ~10-150 ms, so `useGraphAsk` replays the stream on a watchable timeline: keywords, then matched entities (~240 ms each), then traversed relationships, then theme relationships, then evidence chunks, then the answer as it streams.
- **On the canvas** (2D and 3D):
  - The retrieved subgraph is merged into the view, even if filters or the node cap hid it, and the camera frames it.
  - Matched entities get a pulsing gold halo, with a ripple when first reached; entities reached through relationships get a softer ring.
  - Traversed relationships turn gold with flowing particles; theme matches turn cyan with particles. Everything else dims.
- **Trace panel.** Shows the streamed answer (minimal markdown; entity names and `[n]` citations are clickable and hover-spotlight the graph), then "How the agent found this": step status, keyword chips (identifier vs theme), matched entities with match type and score, relationships, and ranked evidence chunks. It offers **Replay** (no new request) and **Clear**.
- **Model.** The answer uses the active LLM provider (`stream_complete` in `app/llm/runtime.py`).
  - Reasoning is never shown as answer text. Reasoning models report `answer_thinking` progress, and OpenRouter calls request `reasoning.effort=low` so the 2500-token budget is not spent on thinking.
  - If the budget still runs out, or the provider fails or is offline, the circuit breaker is respected and the deterministic offline engine answers from the same retrieved context, with citations.

---

## 11. Implementation Checklist

- [x] Create project foundation & repository blueprint
- [x] Define official skills (`frontend-design`, `vercel-react-best-practices`, etc.)
- [x] Author `architecture.md`, `agents.md`, and `DOCUMENT_OF_DONE.md`
- [ ] Implement backend foundation (FastAPI, SQLAlchemy 2, Alembic, PostgreSQL models)
- [ ] Implement secure authentication & session rotation (Argon2id, JWT, refresh cookies)
- [ ] Implement database migrations & idempotent admin bootstrap script
- [ ] Implement attack simulator & rule-based detection engine
- [ ] Implement incidents & events APIs with TanStack Table pagination support
- [ ] Implement LangGraph multi-agent workflows (Triage, Investigation, Response Recommendation)
- [ ] Implement FAISS vector store & knowledge base ingestion
- [ ] Implement Redis-backed WebSocket hub & live event publisher
- [ ] Implement Celery worker & Celery Beat asynchronous tasks
- [ ] Implement React frontend foundation (Vite, React 19, Tailwind CSS v4, HeroUI wrapping layer)
- [ ] Implement global AppShell, sidebar, breadcrumbs, and dark graphite design system
- [ ] Implement all required frontend routes and pages with realistic simulated telemetry
- [ ] Implement native WebSocket connection manager with jitter backoff & React Query sync
- [ ] Implement unit, integration, and E2E verification tests
- [ ] Create multi-stage Dockerfiles and Docker Compose orchestration
- [ ] Verify complete single-command Docker launch and document operations
- [x] Multi-provider LLM gateway (LiteLLM: OpenRouter, Groq, OpenAI, NVIDIA NIM, Ollama) with encrypted keys and Save & Test UI
- [x] Knowledge upload & LightRAG-style graph RAG pipeline (PDF/DOCX/TXT/paste, train-or-draft, status tracking, Granite embeddings, entity/relation graph, dual-level retrieval)

