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

[ celery_notifications ]  (queue `notifications`, concurrency 2: alert e-mails only)
       └─── depends_on: [ redis (ready), backend (ready) ]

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
- `chat_messages`: `id` (UUID PK), `session_id` (UUID FK -> chat_sessions.id), `role` (`user`, `assistant`, `system`), `content` (TEXT, markdown rendering of the blocks), `citations` (JSONB), `model` (VARCHAR(64)), `blocks` (JSONB, the assistant's UI blocks), `meta` (JSONB: `answers`, `reply_to` for a user's answer to a question block), `created_at` (migration `0006_assistant_reports_email`)

### 9. `reports`
- `id` (VARCHAR(36) PK)
- `title` (VARCHAR(255) NOT NULL)
- `report_type` (VARCHAR(64) NOT NULL: `INCIDENT_SUMMARY`, `EXECUTIVE_BRIEF`, `THREAT_ANALYSIS`)
- `incident_id` (VARCHAR(32) NULL FK -> incidents.id)
- `markdown_content` (TEXT NOT NULL)
- `metadata_json` (JSONB NULL)
- `created_by_id` (UUID FK -> users.id)
- `created_at` (TIMESTAMPTZ)
- Attack-report columns (migration `0006_assistant_reports_email`): `source` (`MANUAL`|`AUTO`, indexed), `severity`, `status`, `threat_key`, `threat_name`, `source_ips` (JSONB), `event_count`, `first_seen`, `last_seen`, `data_json` (JSONB, the structured report, see section 10.8), `updated_at`

### 9a. `email_settings` & `notification_deliveries` (migration `0006_assistant_reports_email`)
- `email_settings`: a single row (`id = "default"`): `host`, `port`, `security` (`NONE`|`STARTTLS`|`SSL`), `username`, `password_encrypted` (Fernet, same key as provider API keys), `from_email`, `from_name`, `recipients` (JSONB), `recipient_severities` (JSONB, migration `0008_recipient_severities`: the alert priorities each recipient receives; an address left out receives every severity), `alert_severities` (JSONB, derived from `rules`: the severities with an IMMEDIATE rule), `rules` (JSONB, notification rules, migration `0007_notification_rules`, see section 10.8), `enabled`, `last_test_at`, `last_test_ok`, `last_error`, `updated_by`, `created_at`, `updated_at`
- `notification_deliveries`: one row per alert e-mail: `incident_id`, `kind` (`INCIDENT_ALERT`|`REPEAT_ALERT`), `severity`, `status` (`SENT`|`FAILED`|`SKIPPED` when no recipient takes that severity), `recipients` (the addresses it went to), `error`, `details` (JSONB: `attempts`; for repeats `detections`, `incidents`, `window_minutes`), `created_at` (indexed), and since `0007_notification_rules` `threat_key` (indexed), `threat_name`, `rule` (the reason shown in the e-mail); unique (`incident_id`, `kind`, `severity`), so an incident is e-mailed once per severity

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
| `/logs` | `AppShell` | `LiveLogsPage` | Live log console: synthetic web access logs streamed in real time, colour-coded by level and status class, with filters, KPIs, a per-second status chart, top clients/paths, record detail, and the traffic-pattern controls |
| `/events` | `AppShell` | `EventsPage` | Filterable security event stream |
| `/events/:eventId` | `AppShell` | `EventDetailPage` | Raw event payload & rule match details |
| `/incidents` | `AppShell` | `IncidentsPage` | Incident registry & status management |
| `/incidents/:incidentId` | `AppShell` | `IncidentDetailPage` | Incident overview, timeline, actions |
| `/incidents/:incidentId/investigation` | `AppShell` | `InvestigationPage` | LangGraph multi-agent investigation & RAG |
| `/assistant` | `AppShell` | `AssistantPage` | SOC Assistant with generative UI: charts, incident tables, learned-attack cards, steps, and clarifying questions (choices, calendar, date range, time) |
| `/assistant/:sessionId` | `AppShell` | `AssistantPage` | Specific chat session |
| `/knowledge` | `AppShell` | `KnowledgePage` | Knowledge upload (PDF/DOCX/TXT/MD/paste) with live progress, train-or-draft decision, training status, pipeline stats, retrieval playground |
| `/knowledge/graph?doc=&focus=&depth=` | `AppShell` | `KnowledgeGraphPage` | Interactive knowledge-graph explorer (2D canvas / 3D WebGL): force, clustered and circular layouts with a physics panel, entity-type legend filters, search, 1-2 hop neighbourhood focus, "Show all nodes" / Esc reset, entity & relationship inspector with source evidence, **Ask the graph** with a live agent trace, accessible table view, PNG export, full screen |
| `/knowledge/detections` | `AppShell` | `LearnedDetectionsPage` | Detection logic learned from trained knowledge: lifecycle, KPIs, test-a-log-line, ATT&CK coverage, pattern table with confidence, hits, source document and enable/disable |
| `/knowledge/:documentId` | `AppShell` | `KnowledgeDetailPage` | Pipeline stage stepper, metadata, extracted text, chunks, knowledge graph (entities & relationships), train/retrain |
| `/agents`, `/agents/:runId` | `AppShell` | redirect | Retired Agent Workflows list; redirects to the Agent Floor (`/knowledge/agents`) |
| `/reports?q=&from=&to=&threat=&severity=&page=&size=` | `AppShell` | `ReportsPage` | Attack reports written automatically per incident: search, date-range picker, threat and severity filters, pagination |
| `/reports/:reportId` | `AppShell` | `ReportDetailPage` | Attack report: summary, timing, activity chart, status codes, sources, detections, highlighted log lines, recommendations; copy, Markdown, print/PDF |
| `/settings` | `AppShell` | `SettingsLayout` -> `AiModelSettingsPage` | Multi-provider LLM configuration: provider picker, cost/capability model browser, live catalog, masked API key, Save & Test |
| `/settings/security` | `AppShell` | `SecuritySettingsPage` | Session, MFA, and API token policies |
| `/settings/profile` | `AppShell` | `ProfileSettingsPage` | User preferences & password change |
| `/settings/appearance` | `AppShell` | `AppearanceSettingsPage` | Theme & accessibility preferences |
| `/settings/email` | `AppShell` | `EmailSettingsPage` | Email notifications (admin): SMTP settings, Save & Test (saved only after the test email is delivered), current settings with masked password, edit, pause, remove, recent alert e-mails |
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
- **Theme switching**: Light, Dark or System (default). Stored on the user (`users.theme`, migration `0009`, `PUT /auth/me/preferences`) so it follows the account across browsers, and cached in `localStorage` (`sentrix_theme`) for a flash-free first paint (inline script in `index.html`). `uiStore` applies `html.dark` / `html.light`, follows `prefers-color-scheme` live for System, and adopts the account's theme on sign-in. Colours are semantic tokens (`bg-canvas`, `bg-panel`, `bg-panel-2`, `bg-raised`, `bg-sunken`, `text-ink`, `text-on-accent`) backed by `--sx-*` CSS variables; `html.light` remaps the neutral scale and darkens pastel accent shades so existing classes stay readable. Charts (`lib/chartTheme.ts`), the knowledge-graph canvases and the 3D floor read their colours from the active theme.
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
| `DELETE /knowledge/{id}` | admin, or the uploader for uploaded documents | Remove document, chunks, embeddings, graph contribution and learned patterns (204) |
| `DELETE /knowledge?confirm=DELETE ALL` | admin | Wipe the knowledge base: every document, chunk + embedding, graph entity/relation and learned pattern; republishes an empty index; returns the deleted counts |
| `GET /knowledge/graph/explore?document_id=&types=&q=&limit=&focus=&depth=` | authenticated | Explorer subgraph served from the in-memory index: optional document and entity-type (CSV) filters, name/description search plus 1-hop context (`matched` flags hits), or the 1-2 hop neighbourhood of `focus`; nodes ranked by degree and capped at `limit` (10-600) with `truncated`, `total_nodes`/`total_edges` and pre-filter `type_counts`; 404 for an unknown focus |
| `GET /knowledge/graph/entity/{entity_id}` | authenticated | Entity detail: description, neighbours with relation keywords and weight, up to 6 source-chunk excerpts, source documents; 404 if unknown |
| `POST /knowledge/graph/ask` `{query, mode}` | authenticated | Streams NDJSON (`application/x-ndjson`, `X-Accel-Buffering: no`): the real retrieval trace (`start`, `keywords`, `entities`, `relations`, `subgraph`, `chunks`), then a grounded answer (`answer_start`, `answer_thinking`*, `answer_delta`*, `answer_done` with citations, `done`); `error` on failure. Query 2-500 chars; mode `naive`/`local`/`global`/`hybrid`/`mix` |

Uploads, training requests and deletions are written to `audit_logs` (`KNOWLEDGE_DOCUMENT_UPLOADED`, `KNOWLEDGE_TRAINING_REQUESTED`, `KNOWLEDGE_DOCUMENT_DELETED`, `KNOWLEDGE_BASE_WIPED`). A `KNOWLEDGE_DOCUMENT_DELETED` row is also a tombstone: `scripts/seed_knowledge.py` (run by `bootstrap_admin` on every start) does not re-create a default document an administrator deleted, unless `SEED_RESTORE_DELETED=1`.

#### Delete all: events, incidents, agent runs (`app/core/purge.py`)

These endpoints are for administrators only. Each needs `?confirm=DELETE ALL`, runs in one transaction, returns the deleted counts and writes an audit row. The **Delete all** buttons on `/events` and `/incidents` call them (deleting incidents also deletes their agent runs) after a typed confirmation.

| Endpoint | Deletes | Keeps | Audit action |
|---|---|---|---|
| `DELETE /events` | every security event and its `incident_events` links | incidents | `SECURITY_EVENTS_DELETED_ALL` |
| `DELETE /incidents` | every incident, its event links and the agent runs linked to it | security events; reports (the link is cleared by `ON DELETE SET NULL`); learned-pattern verdicts | `INCIDENTS_DELETED_ALL` |
| `DELETE /agents/runs` | every agent run | incident summaries and recommendations | `AGENT_RUNS_DELETED_ALL` |

`tests/test_purge.py` checks the database effects when `TEST_DATABASE_URL` points at a disposable Postgres database.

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

### 10.4 Live Log Console & Simulated Web Traffic (`/logs`)

`app/weblogs/` produces **synthetic** HTTP access logs for a fictional application (`shop.sentrix.lab`). No network traffic is sent anywhere. Addresses come from RFC 5737 documentation ranges and private ranges.

- **Generator** (`generator.py`, seedable): a baseline mix of browsing, static assets, cart, search, login, checkout and health probes (mostly 2xx/3xx). Seven overlay patterns, each with an intensity from 0 to 1:
  - credential stuffing (401, then 429, then an occasional login that succeeds after a failure streak, CRITICAL);
  - vulnerability scanner (sensitive-path probes, 404/403);
  - SQL-injection, cross-site-scripting and path-traversal signatures (WAF 403/400, or a 500);
  - an aggressive scraping bot (throttled to 429);
  - an upstream outage (502/503/504 with high latency).
- **Levels.** INFO, WARN (401/403/429, probes), ERROR (5xx), CRITICAL (injection signatures, success after a failure streak). Suspicious records carry a `threat` (pattern, category, signature, MITRE, severity).
- **Hub** (`hub.py`):
  - A background task ticks every 250 ms at `rate_per_second` plus the pattern rates (capped at 60 req/s), keeps a 3,000-record ring buffer and fans batches out to subscribers.
  - It computes rolling 60 s stats: req/s, status classes, levels, threats, p95 latency, top clients and paths, and a per-second series by status class.
  - **Detection is learned, not labelled.** Every record runs through the learned-pattern matcher (section 10.5); matches are attached as `detections`. The simulator's own `threat` label is used only as ground truth for the coverage score (`stats.detection`: attackers caught, request recall, precision, false alarms, requests-to-detect per pattern).
  - **Escalation.** When learned patterns fire, at most one security event per (event type, client) every 10 s goes through the normal `EventService.ingest_event` path (signature `Learned detection: …`, `payload_json.learned_detections`), so correlation, incidents and realtime fan-out apply. The record gets an `event_id` linking to it. With no learned patterns, nothing is flagged.
  - Two web detection rules make sure web telemetry is not labelled as SSH or network activity: `RULE-007` Web Login Credential Stuffing (T1110.004) for HTTP(S) `AUTH_FAILURE`, and `RULE-008` Web Application Vulnerability Scanning (T1595.003) for HTTP(S) `RECON`.
- **API** (`/api/v1/weblogs`, authenticated):
  - `GET /stream`: NDJSON, a snapshot of recent records, then batches, with a `ping` (and status) after 10 s idle; `X-Accel-Buffering: no`.
  - `GET /status`, `GET /scenarios`, `GET /stats`, `GET /recent`.
  - `POST /control` (`running`, `rate_per_second`, per-pattern intensity), `POST /burst` (inject N records of one pattern), `DELETE` (clear the buffer).
- **UI** (`frontend/src/features/weblogs/`):
  - The stream hook reconnects with backoff, keeps 3,000 records and re-renders at most every 200 ms.
  - The console renders the latest 600 matching rows and follows the tail until the analyst scrolls up ("Jump to latest"). **Pause view** freezes the list while counting new lines.
  - Filters: level, status class, threats only, and free-text search (path, query, IP, status, method, UA, message, signature).
  - Colour uses the reference status palette, always paired with a label or icon: 2xx good, 3xx neutral, 4xx warning, 5xx critical. WARN, ERROR and CRITICAL rows get a tinted background and a left accent.
  - The detail panel shows the threat classification, a link to the escalated event, every field, and a copyable Apache combined-format line.

**Escalation weight.** The hub escalates flagged records grouped by (event type, client IP) with a 10 s cooldown per group. Each escalated SecurityEvent carries `payload_json.aggregated_records` (the records it stands for, plus any held back during the cooldown), and `DetectionEngine` sums these weights against the rule's `threshold_count`. A first 20-request burst therefore opens its incident (and sends its alert e-mail) at once, instead of waiting for a second burst to cross the threshold.

**Learned threats name their incidents.** When a learned detection fired on an event (`payload_json.learned_detections`), `DetectionEngine` uses that threat's rule ahead of the generic built-in rule for the event type (an RCE burst is a `WEB_EXPLOIT`, which the built-in SQL injection rule also claims). A learned threat with the same MITRE technique as a built-in rule keeps the built-in's threshold. Incidents correlate on source IP, category **and** technique, so two different attacks from one address are two incidents. A new incident queues an alert sweep 2 s later (`kick_email_dispatch`, one per burst via a Redis `SET NX`), so the email does not wait for the 20 s beat.

**Live attack mode** (`POST /weblogs/campaign`, *Simulate attacks* on the Agent Floor): starts background traffic and, every 10–25 s (first after 1.5 s), launches a random learned web attack (approved emulation, 15–40 requests, its own attacker addresses) through the same `burst` path, and broadcasts a `campaign` stream message with the status and the next launch time. Stopping it also stops the traffic it started.

**IP intelligence** (`app/intel/`, `GET /intel/ip/{ip}`, `GET /intel/ips`): what the address did (events, requests, targeted paths, status codes, user agents, first/last seen, incidents) from the database, plus location, network and reputation. Lab addresses (RFC 5737 documentation networks) get a stable *simulated* profile labelled as such; private addresses are internal; real public addresses are not looked up (no GeoIP database, nothing sent to outside services). The Agent Floor's *Detected* list shows country and city per attack and opens a details window.

### 10.5 Threat-Pattern Learning (`app/learning/`, `/knowledge/detections`)

Training does not only make knowledge retrievable: it turns it into **detection logic**, the way a detection engineer turns a threat report into rules.

| Kind | Meaning | Example |
|---|---|---|
| `SIGNATURE` | Regex over a log field (`path`, `query`, `user_agent`, `message`, `status`, `request` = "401 post /api/auth/login", `any`) | `\bunion\s+select\b` on `query` |
| `IOC` | Literal indicator (IP, domain, hash, URL) from an IOC context; defanged values accepted, private IPs and citation URLs ignored | `45.155.205.12` |
| `THRESHOLD` | N selected requests from one source in a window; while a source is over it, all its requests are flagged | 5 × `401/429` on a login endpoint in 60 s |
| `WATCH` | Investigation guidance, not matched; fed to the agents as a watchlist | "Look for a successful login after a failure streak" |

- **Extraction** (`extractor.py`), stage `LEARNING` of the training pipeline:
  - a playbook of 8 techniques (SQLi, XSS, path traversal, credential stuffing, scanning, scraping, C2, exfiltration) activates vetted detections when a document discusses that technique;
  - document-specific evidence: quoted literals (URL-decoded), Windows event IDs, IOCs, numeric thresholds ("10 rejected requests within 1 minute"), and bullet items under *Detection / Indicators / Monitor / Hunt* headings;
  - an optional LLM pass (`llm.py`, active provider, strict JSON) adds detections the playbook does not know.
- **Validation** (`validation.py`): compile, length ≤ 300, no nested quantifiers, no empty-string match, and a replay over 600 known-good requests (reject at > 0.5 % matches). Rejections are reported per training run.
- **Store** (`threat_patterns`, migration `0004`): linked to the document with `ON DELETE CASCADE`; re-training keeps each pattern's track record (hits, verdicts, status). `knowledge_documents.pattern_count` holds the count.
- **Matching** (`matcher.py`): fields are URL-decoded twice and lower-cased first. Each process polls a cheap `count + max(updated_at)` version every 5 s and recompiles on change; identical patterns from several documents match once. Hit counts are flushed in batches. Matching runs on every web-log record and on every ingested event without `learned_detections`.
- **Feedback** (`POST /incidents/{id}/verdict` `{verdict: TRUE_POSITIVE|FALSE_POSITIVE}`): updates every learned pattern that fired on the incident's events. Confidence = (tp + 4·prior) / (tp + fp + 4). A changed verdict is reversed first, so each incident counts once. FALSE_POSITIVE closes the incident; a pattern with ≥ 5 false positives and confidence < 0.3 is auto-suppressed (`NOISY`). The verdict is stored on `incidents.analyst_verdict` and audited (`INCIDENT_VERDICT`).
- **Agents**: the investigation state carries `learned_detections` (patterns that fired, with confidence) and `watchlist` (WATCH items for the incident's technique, falling back to its tactic). The Triage and Investigation prompts include both; the investigation turns outstanding watch items into `identified_gaps`.
- **API** (`/api/v1/learning`): `GET /patterns?kind=&status=&document_id=&q=`, `GET /summary`, `PATCH /patterns/{id}` (analyst/admin: ACTIVE ↔ DISABLED), `POST /test` (run all active patterns on a log line, no hit counting), `POST /relearn` (admin: heuristic re-learning of every indexed document, track records kept). `bootstrap_admin` backfills patterns for documents trained before this feature.
- **Simulators run only learned attacks** (`app/learning/coverage.py`). `/weblogs/scenarios` and `/simulator/scenarios` report `learned` per scenario. The live web-log simulator needs *detectable* coverage (an active SIGNATURE, IOC or THRESHOLD for the attack's event type and technique). The event simulator needs *known* coverage (any learned pattern for the technique, including WATCH). Enabling or bursting an unlearned attack returns 422. Attacks whose knowledge is deleted are switched off automatically, and the Auto Feeder stops. Operational conditions (the upstream outage) are not attacks and are always available. The Auto Feeder state lives in Redis (`sentrix:simulator:state`) so the Celery beat task sees what the API set. It emits `rate_per_minute / 4` events per 15 s tick.
- **UI**: `/knowledge/detections`; the *Learned detections* KPI and link on `/knowledge`; the coverage strip, "Detected only" filter, "○ undetected" markers and *SENTRIX detection* / *Simulator ground truth* panels on `/logs`; the *Learned detections & verdict* card on incident pages.

---

### 10.6 Threat Emulation Lab (`app/threats/`, `app/emulation/`, `sandbox` service)

**Data model** (migration `0005`): `threats` (catalogue: key, kind ATTACK|OPERATIONAL, source SEED|LEARNED, tactic, technique, event type, doc triggers, procedure, observables, evidence), `threat_patterns.threat_id`, versioned `emulations` (DRAFT → VERIFYING → AWAITING_APPROVAL → APPROVED/REJECTED/FAILED → RETIRED; one APPROVED per threat and surface), `emulation_runs`, and `threat_pipeline_runs` (step log shown in the UI). Nothing about a threat is hardcoded: the extractor, matcher, simulators and correlation fallback (`LEARNED-<KEY>` rule) all read the catalogue.

**Template first** (`template.py`): during training the author node does not call an LLM. Each active, non-WATCH detection becomes a probe proven to match it: the IOC literal, else evidence or rationale text that the regex matches, else an example generated by walking the regex (`re._parser`). The probe is placed on the detection's `match_field` (query, path, user agent, message, status, or a parsed `request`). The generated `generate(ctx)` replays the probes from one attacker, so it passes the detection check by construction (measured: ~0.2 s per threat, and every live threat that has detections passes). Training builds one emulation per threat and skips threats with no detections. The AI judge is skipped for template code (`judge_skip`), and template authors are never sent to `refine_detections`. When no probe can be built, `agents.offline_emulation` is used.

**AI paths** (*Rebuild with AI*, *AI rewrite*): `pipeline.Builder` runs `author → verify → (refine_detections once) → author …` up to `EMULATION_MAX_ATTEMPTS` (2), inside a wall-clock budget of `EMULATION_AI_BUDGET_SECONDS` (90 s; each AI call is wrapped in `asyncio.wait_for`, and `route` ends the run when the budget is spent). If the model fails or times out, a rebuild falls back to the template. The verifier is unchanged: runs the code in the sandbox and checks, in order: policy, execution, telemetry schema, detection (threat recall ≥ 0.5, ≥ 1 attacker caught, false alarms ≤ 10 %; operational threats must *not* be flagged), and an optional AI-judge faithfulness score ≥ 0.6. Each failure's feedback goes back to the agent. The sandbox keeps the first `ctx.count` records; an emulation that yields more fails at execution with the number discarded, because its last stages (for example a success after a spray) would otherwise vanish silently. The judge reads an overview of every record in order (each distinct kind of record and how many) plus a sample that includes the first record of every kind, so multi-stage attacks are judged on all their stages. `ctx.benign()` returns a normal record for the emulation's own surface. The best attempt is saved with its full attempt history. Modes: `build` (training / rebuild), `rewrite` (admin instruction + automatic context), `verify` (admin hand edit, no AI changes). With no AI model, an offline template built from the threat's quoted indicators is used. Agent calls retry once on empty / cut-off JSON with a larger token budget.

**Approval gate**: stored in the database (`AWAITING_APPROVAL`), not a LangGraph interrupt, so it survives restarts. `POST /emulations/{id}/approve` (admin, audited with the code's SHA-256) publishes the version and retires the previous one.

**Sandbox**: `Dockerfile.sandbox` (standard library only) serves `POST /run` on the internal `sentrix_sandbox` network. Each run is a fresh `python -I child.py` with an AST policy (allow-listed imports, no `_` attributes, no `eval`/`open`/`getattr`/classes), restricted builtins and import hook, and rlimits (CPU 5 s, 768 MB, no file writes, no processes, 10 s wall clock). The container is read-only, user 65534, `cap_drop: ALL`, `no-new-privileges`, 1 GB / 64 pids. The backend fails closed when no sandbox is configured (`SANDBOX_URL`; `SANDBOX_ALLOW_LOCAL` is for tests only). Note that the sandbox container shares the internal network with the backend and worker, so it can reach their HTTP ports; emulation code itself cannot open sockets.

**Simulators**: `emulation.registry` mirrors APPROVED emulations (polled like the matcher), and `RecordPool` pre-generates batches in the sandbox so the 0.25 s web-log tick never waits. A scenario is offered when an approved emulation exists and (for attacks) detections for the threat are active.

### 10.7 Agent Floor: live 3D view of the training pipeline (`frontend/src/features/agentfloor/`)

`/knowledge/agents` shows the four pipeline agents (Threat Analyst, Detection Engineer, Emulation Engineer, the Judge) as vinyl-toy characters in a three.js office, acting out each pipeline run step by step. Every action maps to a real step in `threat_pipeline_runs.steps`; nothing is a canned loop.

```text
pipeline steps (+ structured step.data) ─► storyboard (beats) ─► planner (per-agent tasks + world effects)
                                                │                         │
                                     deriveBoard (state at any beat)      ▼
                                                              AgentActor (navigation, sit/stand, gaze, props)
                                                                          │
                                                              Character (jointed rig, procedural pose layers,
                                                                         3D eyes, painted expressions)
```

- **One run per training, from the first page**: `train_document` opens the TRAINING run as soon as training starts and logs the document work into it: `READ` steps for open, chunk, embed and extract (pages, chunk count, headings, embedding model, entity samples), then `INDEX` steps for the graph merge and the published index. Discovery reuses the same run, so the floor shows the Threat Analyst reading the PDF before any threat is found.
- **Step data**: `log_step(..., data=)` records structured facts with each step. These include threats found (DISCOVER), detections per threat (DETECT), attempt, mode and admin instruction (EMULATE), a code preview, each verification check with recall and judge score (VERIFY), missed records and added rule names (REFINE), and the version awaiting approval. Older runs without `data` are parsed from their messages.
- **Storyboard / planner** (pure, unit-tested): a beat becomes tasks such as walk, sit, face, act, hold a prop, hand over, wait for a teammate's signal, and sustained work. A beat also has world effects: screens, sticky notes, rack LEDs, stamps and the approval tray. Handoffs are synchronised with named signals.
- **Director** (`engine/world.ts`) has three modes. *Live* follows a running pipeline (polled every 2 s). The newest step's work stays open until the next step arrives, and playback speeds up ×1.4 to ×3 when steps queue up. *Replay* acts out a finished run from any beat; jumps rebuild the office state with `deriveBoard`. *Rest* shows the end state.
- **Threat board**: shows every threat SENTRIX has learned (`/threats`, those with detections or learned from a document), each tagged *Ready to simulate* (approved emulation and live detections, so it appears in Logs → Traffic), *Needs approval* or *Learning*. Threats the current run discovers are left off until the analyst pins them.
- **SOC mode** (`soc.ts`, pure and unit-tested): when no pipeline is being acted out, the office follows the live web-log stream (`/weblogs/stream`, the same feed as `/logs`). The team behaves like a SOC, with no random wandering:
  - While traffic flows, every agent monitors from their own desk. Their screens show the live stream, the learned detections that fired, the simulated attack telemetry and the alert review queue.
  - While logs are idle, the team holds a stand-up at the meeting table (`standupAgenda` in `soc.ts`, facts from `standupFacts.ts`). It is a short conversation about what actually happened, rebuilt from the latest data each round: a recap of a recent incident (the Detection Engineer names it, the Threat Analyst gives severity, MITRE technique and status, the Judge says whether its alert email went out, bounced, was filed or was not due under the rules), what was learned in the last 7 days (source document, live detections, whether its emulation can be replayed), and the approval queue. Each round recaps a different incident. Standing items (rotated) fill in only when nothing is new.
  - When a learned detection fires, the Detection Engineer raises the alert (red alert screen, red rack beacon). The Threat Analyst walks over to triage it. The Emulation Engineer says whether it matches a red-team emulation. The Judge files it for a human: no automatic response.
  - During a pipeline, agents not involved in the current step stay at their desks.
- **Red team**: a fifth character, a hooded *simulated attacker*, sits at the red-team desk with a laptop and a mirrored console. A *Simulate* panel under the viewport lists the learned attacks (`/weblogs/scenarios`, `learned && !operational`) and calls `POST /weblogs/burst`. The attacker types the run on the laptop, the synthetic records stream into the feed, and the agents detect them. Attack records started from `/logs` also wake the attacker. Only approved, sandboxed emulations that produce synthetic lab telemetry can be simulated.
- **Live narration**: the *Now* card says in one sentence which agent is working and what it is doing; the full step-by-step story is in *Every training step*.
- **Follow (cinematic camera)** (`cinema.ts`, pure and unit-tested; `OfficeWorld.updateCinema`): the camera follows every simulated attack, and every training run, step by step.
  - *Attacks*, in one continuous shot of 9 steps: red-team monitor → server access log → Detection Engineer's screen → the alert → tracking the Threat Analyst to triage → the analyst's screen while the report is written → the Judge's desk (read, stamp) → the email outbox (posting, or the bounce; with email off, the analyst filing the report) → the whole office.
  - *The camera leads, the office follows.* The world holds each reaction until the camera has arrived on the shot that shows it (director cues): the detection screen turns red, the team reacts to the alert, the analyst starts writing, the Judge starts reading (`dispatch:<id>:review`) and posts the envelope (`dispatch:<id>:post`) only once the camera is there. Filmed routines run about 1.3× slower (`paced`). Holds count from the camera's arrival (attack 5 s, logs 7 s, detection 6 s, alert 5.5 s, report ≥7 s, review until 1.5 s after the stamp, email ≥6 s), and each step waits for its real event (alert, dispatch, `ready`, `stamped`, mailed signals) with timeouts (no detection in 22 s, no email decision in 25 s), so the camera is never stranded.
  - *Live label*: a headline (what is happening), an *On screen* line with live data (attack requests and how many were flagged, the newest request, confidence and source IP, incident and severity, recipients, bounce reason, and a closing summary such as "detected 3 s after launch → CRITICAL incident → emailed to 2 recipients"), and a tracker of all steps (done, current, still to come).
  - *Training runs*: each pipeline beat frames the agent and screen that act it out (`trainingShot`), with the beat's title and narration in the label and a 6-stage tracker (Read, Threats, Detections, Emulation, Sandbox check, Approval) that never moves backwards.
  - *Follow attacks* in the camera toolbar turns it off (remembered per browser). *Take control*, dragging, zooming or a camera preset ends the current sequence: held reactions play at once, and the orbit limits widen to include the current angle, then ease back, so handing control back never jumps. During a training run, Take control lasts until the run ends. While a report is written, the analyst's and Judge's screens show it instead of the live feed.
  - *After training*: steps that arrive once a run has finished training (an administrator's approvals, then *Published*) are acted out too. A published run ends with a finale: the team celebrates, the camera returns to the whole-office view, and the label reads *Training completed successfully* with what the run taught (new threats, live detections, emulations approved) for 9 real seconds. A run is closed (`DONE`) as soon as its last emulation is reviewed (`service._settle_pipeline_runs` flushes the decision first, because sessions do not autoflush), and on startup `settle_stuck_runs` closes runs left waiting although every emulation was already reviewed.
  - *Simulate attacks* lists every threat with an approved emulation, searchable, filterable (All, New, Web, Host & network) and paged 12 at a time. Threats learned in the last 48 hours carry a *NEW* tag and come first. Learned threats that cannot run yet are listed underneath with the reason (waiting for approval, or no log detection learned yet, so no simulation). Approving an emulation refreshes the list at once.
  - Floor name tags show each agent's two jobs (for example *Threat Analyst · what the attack is · triage + reports*, *Detection Engineer · how to spot it · raises alerts*).
- **Attack report e-mails**: when an alert e-mail is sent or bounces, the Threat Analyst writes the report on screen and the Judge reviews, stamps and posts it at the *Email outbox* (camera preset *Email outbox*); the narration panel shows the dispatch in the severity's colour. See section 10.8.
- **Knowledge library**: the bookshelf spines carry the knowledge documents' titles (amber while training, pale for drafts), with a "N documents · M trained" sign. The shelf updates live from the knowledge list.
- **/logs entry point**: once per session (with "don't ask again"), `/logs` asks whether to stay on the raw logs or watch the agents in 3D. A header button links there at any time.
- **Characters** are procedural: lathe-sculpted body parts, glossy clear-coat materials, canvas-textured outfits with role emblems, hair shells with strand textures, and role accessories. Body language comes from layered poses: stand/sit, gait driven by distance walked, activity, held prop, gaze and noise-driven micro-motion.
- **Following an upload**: the upload dialog's training step links to `/knowledge/agents?doc=<id>`, which waits for that document's run and follows it live. When a run ends, the stepper reaches *Approve* and the *Now* card offers *Review & approve*; after approval the threat appears in the *Simulate a threat* bar.
- **UI** (kept deliberately simple): a six-step *Training progress* stepper (`stepper.ts`: Read → Learn → Detect → Simulate → Approve → Ready, with the run's duration excluding the approval wait); the 3D viewport (camera chips Overview, Threat board, Red team, Email outbox; playback controls when replaying) beside a *Now* card (`NowCard.tsx`: one sentence on what is happening, in priority order alert e-mail > detection > red-team attack > training beat > approval waiting > idle, with a *Review & approve* button) and a *Detected* card (incidents of the last hour, each with its alert e-mail status from the delivery log); a *Simulate a threat* bar; and two collapsed sections, *Live logs* and *Every training step*. The 3D backdrop follows the theme.

### 10.8 SOC Assistant generative UI, attack reports and e-mail alerts

**Assistant** (`app/assistant/`): answers stream chunk by chunk. `POST /api/v1/assistant/sessions/{id}/messages/stream` returns NDJSON events (`start`, `status`, `delta`, `blocks`, `done` or `error`); the model writes a short markdown answer (streamed as it is generated through `stream_complete`), then `@@BLOCKS@@` and a JSON object with UI blocks (`text`, `callout`, `stats`, `steps`, `table`, `chart`, `incidents`, `threats`, `evidence`, `question`, `actions`) and follow-ups. Answers are to the point: the first sentence is the answer, about 60 words of text, 1-3 supporting facts, no generic approval/"simulated" disclaimers (the UI and the approval gate handle that), log evidence as one `evidence` block (the incident's key matched log lines from its attack report plus a link to the rest), at most two blocks besides actions and questions. The server enforces this where a model drifts (drops boilerplate callouts, an "Evidence" section repeated in the text and bullets that repeat the incident table; writes a lead sentence when the model returned only blocks). The model only chooses filters and metrics for `chart`, `incidents`, `threats` and `evidence`; `blocks.resolve()` fills them from the database, so SOC numbers are never invented. `context.py` adds a live SOC overview to every prompt: recent and open incidents with timing, sources and report links, the attacks SENTRIX has learned (when, from which document, detections, hits, last detection, incident count, peak hour UTC, simulatable) and breakdowns by severity, source and threat. Ambiguous questions get a `question` block (single or multiple choice, date, date range, time, date and time, text); the answer is posted back with `answers` and `reply_to` (`chat_messages.meta`). Without an LLM, or when the model's output is unusable, `compose_offline()` produces the same kinds of blocks deterministically and they are streamed the same way. **Semantic cache** (`cache.py`): a self-contained question with the same meaning (local Granite embeddings, cosine ≥ 0.88) and the same key terms (severity, time window, numbers, IDs, IPs, action such as detect vs contain, attack named, negation), asked while the SOC state is unchanged (documents, threats, detections and, for live questions, incidents), is answered from Redis instantly; data blocks are re-filled on every serve. Live answers expire after 15 min, knowledge answers after 12 h; cached messages are marked (`meta.cached`). The frontend renders the stream with a Stop button (`features/assistant/AssistantPage.tsx`) and blocks with recharts (`AssistantBlocks.tsx`). See `skills/sentrix-soc-assistant/SKILL.md` section 5.

**Attack reports** (`app/reports/auto.py`): Celery beat runs `sync_attack_reports_task` every 15 s on the default queue (`incident_followups_task` remains as an alias). It writes one report per incident (`id = auto-<incident id>`, `source = AUTO`) and rewrites it when the incident changes or the generator version (`GENERATOR`) is bumped. Reports are deterministic (no LLM call). `data_json` holds the summary, incident and threat, attack window (first and last seen, duration), counts, sources (with per-source status codes), targets, HTTP status codes, a zero-filled timeline, the learned detections that fired, up to 60 log lines with highlighted matches, and recommendations. It covers the incident's linked events plus events of the same type from the same source, from 15 minutes before the incident until its last update. `markdown_content` is the Markdown export.
- `GET /api/v1/reports?q=&from=&to=&threat=&severity=&source=&page=&page_size=` returns `{items, total, page, page_size, pages}`; `from`/`to` filter the attack window; `q` searches title, incident, threat, IPs and content.
- `GET /api/v1/reports/threats` returns threat facets; `GET /api/v1/reports/{id}`; `POST /api/v1/reports/generate` rebuilds an incident's report now.

**E-mail alerts** (`app/notifications/`): SMTP via `smtplib` in a worker thread. The settings form has seven fields: SMTP host (`EMAIL_SMTP_HOST`), port (`EMAIL_SMTP_PORT`), use TLS (`EMAIL_SMTP_USE_TLS`: STARTTLS, or implicit TLS on port 465; off = plain), username, password, from email (`SMTP_FROM_EMAIL`) and from name (`EMAIL_SMTP_FROM_NAME`). **Alert recipients** are entered as chips (type an address and press comma or Enter, or paste a list; invalid addresses are flagged) with a table of which priorities each address receives (CRITICAL, HIGH, MEDIUM, LOW; column headers show the rule for that severity and toggle the whole column). An alert goes only to the addresses ticked for its severity (INFO counts as LOW); if nobody takes it, the delivery is recorded as `SKIPPED` and not retried. With no recipients, alerts go to the From address. The first Save & Test carries the recipients; afterwards `PUT /settings/email/recipients` saves them without a new SMTP test, and editing the SMTP settings keeps them. `POST /api/v1/settings/email/save-test` sends a test e-mail first and saves only if it was delivered; failures are classified (authentication, connection, timeout, TLS, refused recipient or sender) with a hint, and nothing is stored. A blank password keeps the stored one.

- **Background delivery**: e-mail never runs in the API or the report worker. Beat queues `dispatch_email_alerts_task` every 20 s (expires after 19 s) on the `notifications` queue, consumed only by the `celery_notifications` service. A Redis lock (`sentrix:lock:email-alerts`, 240 s, fails open) keeps sweeps from overlapping. A sweep sends at most 10 e-mails, and a failed e-mail is retried up to 3 attempts.
- **Rules** (`rules.py`, `email_settings.rules`, `PUT /settings/email/rules`, Settings > Email Notifications > *Notification rules*): each severity is `IMMEDIATE` (one e-mail per incident and severity), `REPEATED` (one e-mail once a threat has been detected `count` times within `window_minutes`, then quiet for `max(cooldown, window)`) or `OFF`. Defaults: CRITICAL and HIGH immediate, MEDIUM after 5 detections in 1 hour, LOW off, cooldown 60 min. Per-threat overrides, keyed by the learned threat, take precedence over the severity rule, except that with `critical_always` (default on) a CRITICAL incident is always e-mailed immediately. Repeats are grouped by learned threat (else MITRE technique, else category) and count the incidents' events in the window. Every e-mail and delivery records the rule that sent it ("MEDIUM incidents: email after 5 detections within 1 hour"). Only incidents updated after the settings were created, and in the last 24 h, are considered.
- **E-mail design** (`template.py`), modelled on CISA's Federal Incident Notification Guidelines and NIST SP 800-61r3: subject `[TLP:AMBER] [SEVERITY] <threat> from <defanged source> · <incident>`, a hidden preheader, the SENTRIX logo (`EMAIL_LOGO_URL`) on a dark brand bar with a FIRST TLP 2.0 `TLP:AMBER` marker, and a severity colour theme (CRITICAL red, HIGH orange, MEDIUM amber, LOW blue). Sections: bottom line up front, key figures (events, sources, duration, detections), incident details (attack vector, MITRE technique, target, first and last seen), functional impact derived from the HTTP status codes (blocked, possible impact, errors), indicators of compromise with attacker IPs and URLs defanged (`198.51.100[.]7`, `hxxp`), learned detections that fired, highlighted evidence log lines, recommended actions (marked as requiring human approval), links to the incident and report (`PUBLIC_APP_URL`) and *Why you got this* with the rule. Table-based layout with inline styles; a 620 px media query stacks columns and makes buttons full width on phones. The repeat e-mail summarises the incidents and detections in the window; the test e-mail lists the rules in effect.
- **Endpoints** (admin-only, audited unless noted): `GET /settings/email` (password masked, `rules`, `rules_summary`), `POST /settings/email/test`, `POST /settings/email/enabled`, `PUT /settings/email/rules` (404 until SMTP is configured), `GET /settings/email/preview?kind=INCIDENT_ALERT|REPEAT_ALERT|TEST&severity=` (`{subject, html, text}` from sample data; the settings page renders it in a sandboxed iframe at desktop or phone width), `GET /settings/email/deliveries`, `DELETE /settings/email`, and `GET /api/v1/notifications/activity?minutes=` (any signed-in user; recent deliveries without addresses plus new CRITICAL/HIGH reports, used by the Agent Floor).
- **Agent Floor** (section 10.7): `useDispatchFeed` polls `/notifications/activity` every 6 s and plays only what is new since the page opened. The Threat Analyst writes the report on their monitor (TLP:AMBER header, severity band, defanged lines) and hands it to the Judge, who reviews it, stamps it and posts it into the *Email outbox* next to their desk. The envelope flies out with a severity-coloured trail (sent) or bounces back with a red pulse (failed, with the error kind). When e-mail is disabled, new CRITICAL/HIGH reports are filed on the bookshelf instead. Alerts raised during a dispatch leave the analyst and the Judge to finish it; during a pipeline run only the outbox animates.

### 10.9 Live AI investigation and report exports

**Live AI investigation** (`app/agents/live.py`, `POST /api/v1/agents/investigate/stream`): *Run AI Investigation* on an incident opens a modal (`features/incidents/AiInvestigationModal.tsx`) instead of leaving the page. The endpoint runs the same LangGraph agents one node at a time and streams NDJSON: `start` (run id, model, stages), `step` (`context`, `triage`, `knowledge`, `investigate`, `response`, `report` becoming `active` or `done`, with a one-line result), `thought` (reasoning lines derived from each agent's output: the attacker and its simulated location, the most-hit request, learned detections that fired, the triage summary, retrieved sources, hypotheses with confidence, gaps, the first containment steps), then `report` and `done` (or `error`). The attack context is built from the stored telemetry only (`build_context`: attacker IP and GeoIP profile, volume, window, top requests, user agents, status codes, sample requests, timeline, indicators). The final report adds an executive summary, narrative, impact, root cause, hardening recommendations and confidence, written by the model configured in *Settings > AI Models* from the agents' findings (strict JSON, validated); if no model is configured or the answer is incomplete, a deterministic report grounded in the same telemetry is used and marked `engine: heuristic`. Findings are stored exactly like `POST /agents/investigate` (`AgentService.prepare_investigation` / `persist_investigation`), and the report is kept on `agent_runs.output_state.report`. The response plan stays simulated and requires analyst approval. The model is never chosen per run: the investigation page's model picker was removed, and `model_override` is ignored.

**Report exports** (`app/reports/export.py`, `GET /api/v1/reports/{id}/export?format=pdf|xlsx`): the report page's *PDF* and *Excel* buttons download designed files (reportlab and openpyxl). The PDF has a dark brand band with the SENTRIX AI logo (`app/reports/assets/logo_dark.png`, flattened on the brand navy so the transparent logo prints cleanly), a severity pill, a facts grid, summary, key figures, an activity bar chart, the latest AI investigation for the incident (narrative, impact, root cause, hypotheses, indicators, recommendations), sources, detections, the response plan and up to 60 log lines with matches in red; every table cell is a wrapping paragraph, so long requests break inside their column, and headers repeat on each page. The workbook has a Summary sheet (logo on a navy title band, facts, summary, key figures, AI findings) and one sheet per table (Sources, Detections, Indicators, Hypotheses, Timeline, Response plan, Log evidence) with styled headers, frozen header rows, filters, fixed column widths, wrapped text, real date cells (UTC) and percentage formats. Reports without structured data export their Markdown.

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
- [x] SOC Assistant generative UI (blocks, server-resolved data, clarifying questions), automatic per-incident attack reports, SMTP e-mail alerts with Save & Test
