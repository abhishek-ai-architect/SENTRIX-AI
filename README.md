<div align="center">
  <img src="docs/assets/logo.png" alt="SENTRIX AI — Neon Orbital Shield Emblem" width="180" />
  <h1>SENTRIX AI</h1>
  <p><strong>Autonomous AI-Augmented Security Operations Center (SOC)</strong></p>
  <p><em>Enterprise-grade incident triage, multi-agent LangGraph investigations, graph-augmented RAG (LightRAG architecture), real-time WebSocket distribution, and Apple-inspired dark graphite UI.</em></p>

  <p>
    <a href="compose.yaml"><img src="https://img.shields.io/badge/Docker%20Compose-v2-blue?logo=docker" alt="Docker Compose" /></a>
    <a href="frontend/"><img src="https://img.shields.io/badge/React-19.0-61DAFB?logo=react" alt="React 19" /></a>
    <a href="backend/"><img src="https://img.shields.io/badge/FastAPI-0.115-009688?logo=fastapi" alt="FastAPI" /></a>
    <a href="backend/"><img src="https://img.shields.io/badge/Python-3.12-3776AB?logo=python" alt="Python 3.12" /></a>
    <a href="compose.yaml"><img src="https://img.shields.io/badge/PostgreSQL-16-336791?logo=postgresql" alt="PostgreSQL 16" /></a>
    <a href="compose.yaml"><img src="https://img.shields.io/badge/Redis-7-DC382D?logo=redis" alt="Redis 7" /></a>
  </p>
</div>

---

## 1. Executive Summary

SENTRIX AI provides real-time security telemetry monitoring, rule-based threat correlation, multi-agent AI investigations via LangGraph, and grounded cybersecurity knowledge retrieval using a LightRAG-style knowledge graph plus vector search.

> [!IMPORTANT]
> **Simulated Environment Disclaimer**: SENTRIX AI is designed for cybersecurity operations training, simulation, and workflow orchestration. It does not interface with physical production enterprise endpoints or execute destructive network commands without authorized human oversight.

---

## 2. How It Works

1. **Train knowledge.** Upload threat research, MITRE techniques or playbooks. SENTRIX chunks and embeds them and builds a knowledge graph of entities and relationships. It also **learns detection patterns**: log signatures, IOCs, per-source thresholds and watch items, each tested against normal traffic before going live.
2. **Watch live traffic.** The Live Log Console streams access logs from a simulated web shop. Every line is checked against the learned patterns, and matches are flagged in real time.
3. **Escalate and investigate.** Detections become Security Events and are correlated into Incidents. LangGraph agents triage and investigate them, grounding their answers in the knowledge graph.
4. **Human decides.** Response plans stay simulated until an analyst approves them. Analyst verdicts (real threat or false positive) make the learned patterns more or less confident, so detection improves over time.

The simulators only offer attacks SENTRIX has learned, so everything you inject can be detected. Train a document about a new attack and it unlocks.

### Knowledge Graph (3D)

Entities and relationships extracted from trained documents: the same graph the agents retrieve from. It can be viewed in 2D or 3D, filtered by document and entity type, or queried with *Ask the knowledge graph*.

<p align="center">
  <img src="docs/assets/screenshots/knowledge-graph-3d.png" alt="SENTRIX knowledge graph in 3D view" width="900" />
</p>

### Live Log Console (`/logs`)

Live access logs, colour-coded by level and status, with traffic charts, top clients and paths. The *Learned detection coverage* strip scores SENTRIX's learned patterns against the simulator's ground truth: attackers caught, recall, precision, false alarms and requests needed before detection.

<p align="center">
  <img src="docs/assets/screenshots/live-log-console.png" alt="Live Log Console with learned detection coverage and traffic simulator" width="900" />
</p>

Click any line to see which learned pattern flagged it, which document it was learned from, and what the simulator actually injected.

<p align="center">
  <img src="docs/assets/screenshots/live-log-detail.png" alt="Log record detail with SENTRIX detection and simulator ground truth" width="900" />
</p>

---

## 3. Core Capabilities

- **Real-Time Telemetry & Attack Simulation**:
  - Live WebSocket telemetry stream with exponential backoff and jitter reconnection.
  - Interactive Attack Simulation Studio (`/simulator`) offering only the attacks SENTRIX has learned from trained knowledge, with an Auto Feeder for continuous injection. It covers up to 6 scenarios:
    - `SSH Credential Stuffing & Brute Force` (MITRE T1110.001)
    - `Horizontal Subnet Port Reconnaissance` (MITRE T1046)
    - `Web Application SQL Injection Exploit` (MITRE T1190)
    - `Ransomware C2 Beaconing` (MITRE T1071.001)
    - `Local Sudo Privilege Escalation` (MITRE T1068)
    - `DNS Tunneling Data Exfiltration` (MITRE T1048)
- **LangGraph Multi-Agent Workflows**:
  - **Triage Agent**: Evaluates incoming telemetry bursts, assesses false-positive probability, and assigns MITRE ATT&CK classifications.
  - **Investigation Agent**: Retrieves graph-augmented knowledge (chunks + entities + relationships), correlates event timelines, and produces ranked competing hypotheses.
  - **Response Recommendation Agent**: Synthesizes NIST SP 800-61r2 containment, eradication, and recovery steps.
- **Mandatory Human-in-the-Loop Review Gate**:
  - All automated mitigation plans require explicit human analyst authorization before being marked approved.
- **Knowledge Upload & Graph RAG Pipeline (LightRAG architecture)**:
  - Upload threat research, findings or playbooks as PDF, Word (.docx), .txt/.md or pasted text, with a live byte-level upload progress animation.
  - After upload choose **Start training** or **Keep as draft**. Training chunks the text (structure-aware, sentence-aligned overlap), embeds it with the open-source **IBM Granite Embedding Small R2** model (local ONNX, no API calls), extracts entities and relationships into a knowledge graph, and publishes a dual-level index.
  - Training status (`DRAFT` → `QUEUED` → `PROCESSING` → `INDEXED` / `FAILED`), stage, progress, chunk/entity/relation counts and embedding model are stored per document; a retrieval playground shows exactly what agents will retrieve (naive / local / global / hybrid / mix).
- **Multi-Provider LLM Gateway (LiteLLM)**:
  - Configure **OpenRouter, Groq, OpenAI, NVIDIA NIM, Ollama** or the offline engine from **Settings > AI Models** (`/settings`).
  - Model browser filtered per provider with cost per 1M tokens, context window, capability tags (JSON, Tools, Reasoning, Vision, Long ctx, Fast), and curated free and low-cost picks.
  - Optional live catalog refresh from the provider (OpenRouter live pricing included).
  - Masked API key input with show/hide toggle; keys are Fernet-encrypted at rest and only ever displayed masked.
  - One-click **Save & Test**: sends a live probe completion, then saves and activates only on success, reporting latency and the masked key.
  - Automatic fallback to the offline heuristic engine, with a circuit breaker, if a provider fails.
- **Data Management**:
  - Administrators can **Delete all** records on Knowledge Base, Security Events and Incidents (which also removes their agent runs). A typed `DELETE ALL` confirmation is required, each wipe runs in one database transaction, and it is recorded in the audit log.
- **Interactive SOC AI Assistant**:
  - Conversational investigation chat with grounded citations linked directly to indexed NIST playbooks and MITRE guidance.
- **Enterprise Design System**:
  - macOS-inspired dark graphite default theme with high information density, tabular figures, and zero emojis.

---

## 4. Technology Stack

### Frontend
- **React 19** with strict TypeScript
- **Vite 6** & **Tailwind CSS v4**
- **Lucide React** SVG iconography
- **Motion for React** (`framer-motion`)
- **TanStack Query v5** & **TanStack Table v8**
- **Zustand** state stores
- **Apache ECharts** (`echarts-for-react`)
- **react-force-graph** 2D (canvas, `d3-force`) & 3D (three.js) for the knowledge graph

### Backend
- **Python 3.12** & **FastAPI**
- **SQLAlchemy 2** (Async asyncpg engine) & **Alembic**
- **PostgreSQL 16**
- **Redis 7** (Event pub/sub & task broker)
- **Celery 5** & **Celery Beat**
- **Argon2id** password hashing (`passlib`) & **JWT** access tokens
- **FAISS** embedded vector search & **LiteLLM** / **LangGraph**

---

## 5. Quickstart — Single Command Launch

### Step 1: Clone and Configure Environment
```bash
git clone https://github.com/your-org/sentrix-ai.git
cd sentrix-ai
cp .env.example .env
```

### Step 2: Launch Complete System via Docker Compose
```bash
docker compose up --build -d
```

Docker Compose will automatically:
1. Start PostgreSQL 16 and Redis 7 and wait for healthy status.
2. Run Alembic database migrations (`migrate` service).
3. Idempotently bootstrap the initial administrator user and seed and train the curated MITRE/NIST playbooks through the RAG pipeline (`bootstrap_admin` service).
4. Launch the FastAPI backend, Celery worker, Celery beat, and React frontend.
5. Expose the unified reverse proxy at **`http://localhost:8080`** (or configured `${HTTP_PORT:-8080}`).

### Step 3 (Optional): Connect a Cloud or Local LLM
Sign in as an administrator, open **Settings > AI Models** (`http://localhost:8080/settings`), pick a provider, choose a model (free models are tagged **Free**), paste the API key and click **Save & Test**. No key? The offline heuristic engine stays active.

| Provider | Get a key | Zero-cost starting point |
|---|---|---|
| OpenRouter | https://openrouter.ai/keys | `google/gemma-4-31b-it:free` |
| Groq | https://console.groq.com/keys | `openai/gpt-oss-20b` (free developer tier) |
| NVIDIA NIM | https://build.nvidia.com/settings/api-keys | `nvidia/nemotron-3.5-super-vl-120b-a12b` |
| OpenAI | https://platform.openai.com/api-keys | `gpt-6-luna` ($0.10 / $0.50 per 1M tokens) |
| Ollama | none (self-hosted) | `qwen3:8b` at `http://host.docker.internal:11434` |

Keys can alternatively be supplied as environment variables (`OPENROUTER_API_KEY`, `GROQ_API_KEY`, `OPENAI_API_KEY`, `NVIDIA_NIM_API_KEY` with `AI_PROVIDER` / `AI_MODEL`). Settings saved in the UI take precedence. Set a dedicated `LLM_ENCRYPTION_KEY` in production.

### Step 3b: Watch Live Web Logs
1. Open **Live Log Console** (`http://localhost:8080/logs`) and click **Start traffic** to stream synthetic access logs from the fictional `shop.sentrix.lab` application.
2. In **Traffic simulator**, adjust the baseline rate, and switch on the **learned attacks** (credential stuffing, vulnerability scanner, SQL injection, XSS, path traversal or scraping bot, once a trained document covers them) with an intensity slider, or **Burst** 20 records at once. The upstream outage is an operational condition, not an attack, and is always available.
3. Lines are colour-coded by level (Info, Warning, Error, Critical) and status class. Filter by level, status, **Detected only** or text; **Pause view** to read while logs keep arriving; click a line for its full detail.
4. Detection is done by the patterns SENTRIX **learned from its knowledge base**, not by the simulator. The **Learned detection coverage** strip scores them live against the simulator's ground truth: attackers caught, recall, precision, false alarms and how many requests each attack needed before it was flagged. Attacks no trained document covers show as *missed* (and `○ undetected` in the console).
5. Detections are escalated into **Security Events** (at most one per event type and client every 10 s), so incidents such as *Web Login Credential Stuffing* open automatically. Click **Stop traffic** when done.

### Step 3c: Teach SENTRIX a New Threat
1. Upload a document describing an attack (for example a path-traversal playbook) on **Knowledge Base** and train it. The pipeline's **Learn** stage turns it into signatures, IOCs, thresholds and watch items, each validated against known-good traffic.
2. Open **Learned Detections** (`/knowledge/detections`) to see what was learned and from which document, test a log line, or disable a pattern.
3. Back on **Live Log Console**, the attack that was *missed* is now caught, usually on its first request.
4. On an incident, mark it **Real threat** or **False positive**. The learned patterns behind it gain or lose confidence; patterns that keep producing false positives are suppressed automatically.

### Step 4 (Optional): Add Your Own Threat Knowledge
1. Open **Knowledge Base** (`http://localhost:8080/knowledge`) and click **Add knowledge**.
2. Drop a PDF / Word (.docx) / .txt / .md file (up to 20 MB) or paste text, give it a title and category, and click **Upload**.
3. When the upload finishes, choose **Start training** (chunk, embed and build graph nodes; progress is shown live) or **Keep as draft** (stored only; train it later from its card).
4. Use **Test retrieval** to confirm what the agents will retrieve. Delete a document with the bin icon on its card. Administrators can also **Delete all**, after typing `DELETE ALL` to confirm. Either way the documents, chunks, embeddings, graph nodes and edges, and learned patterns are removed from the database and the retrieval index, and deleted default documents are not re-seeded. Only trained (`INDEXED`) documents are used by agents and the SOC Assistant.
5. Open **Knowledge Graph** (`http://localhost:8080/knowledge/graph`, or **View in graph** on a trained document) to explore the extracted entities and relationships:
   - Hover a node to light up its connections. Click it to see its relationships and the source text it came from. Right-click (or **Focus on its neighbourhood**) to isolate its 1-2 hop subgraph.
   - Switch between **2D** and **3D**, choose a **Force**, **Clustered** or **Circular** layout, and tune repulsion, link length and centre pull in **Physics** (freeze, drag to pin, re-layout).
   - **Show all nodes** (or Esc) returns to the complete graph. Filter by document or entity type, search, switch to the table view, or export a PNG.
   - **Ask the graph**: type a question in the bar at the bottom of the canvas. The graph replays how the agent retrieves context: matched entities glow gold, traversed relationships carry gold particles, theme matches turn cyan, and the rest dims. The answer streams into the trace panel; click entity names or `[n]` citations to jump to them on the graph.
   - Newly trained documents appear on an open graph page within ~15 s, without a reload.

### Default Administrator Credentials:
- **URL**: `http://localhost:8080/login`
- **Username**: `admin`
- **Password**: `AdminSecurePassword2026!` (Configurable in `.env`)

---

## 6. API Documentation

Interactive Swagger and OpenAPI specifications are available once the backend is running:
- **Swagger UI**: `http://localhost:8080/api/docs`
- **ReDoc**: `http://localhost:8080/api/redoc`
- **Health Endpoint**: `http://localhost:8080/health`

---

## 7. Testing

### Run Backend Unit & Integration Tests:
```bash
docker compose exec backend pytest tests/
```

### Run Frontend Unit Tests:
```bash
cd frontend
npm test
```

---

## 8. Architecture & Deliverables

- Detailed system architecture: [`architecture.md`](architecture.md)
- Multi-agent specifications: [`agents.md`](agents.md)
- Living document of done & verification log: [`DOCUMENT_OF_DONE.md`](DOCUMENT_OF_DONE.md)
- Skill instruction packs: [`skills/`](skills/) (including [`sentrix-llm-providers`](skills/sentrix-llm-providers/SKILL.md) and [`sentrix-rag-pipeline`](skills/sentrix-rag-pipeline/SKILL.md))

