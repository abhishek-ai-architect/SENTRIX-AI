<div align="center">
  <img src="docs/assets/logo.png" alt="SENTRIX AI — Neon Orbital Shield Emblem" width="180" />
  <h1>SENTRIX AI</h1>
  <p><strong>Autonomous AI-Augmented Security Operations Center (SOC)</strong></p>
  <p><em>Enterprise-grade incident triage, multi-agent LangGraph investigations, FAISS vector RAG, real-time WebSocket distribution, and Apple-inspired dark graphite UI.</em></p>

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

SENTRIX AI provides real-time security telemetry monitoring, rule-based threat correlation, multi-agent AI investigations via LangGraph, and grounded cybersecurity knowledge retrieval (RAG) using FAISS.

> [!IMPORTANT]
> **Simulated Environment Disclaimer**: SENTRIX AI is designed for cybersecurity operations training, simulation, and workflow orchestration. It does not interface with physical production enterprise endpoints or execute destructive network commands without authorized human oversight.

---

## 2. Core Capabilities

- **Real-Time Telemetry & Attack Simulation**:
  - Live WebSocket telemetry stream with exponential backoff and jitter reconnection.
  - Interactive Attack Simulation Studio supporting 6 adversarial scenarios:
    - `SSH Credential Stuffing & Brute Force` (MITRE T1110.001)
    - `Horizontal Subnet Port Reconnaissance` (MITRE T1046)
    - `Web Application SQL Injection Exploit` (MITRE T1190)
    - `Ransomware C2 Beaconing` (MITRE T1071.001)
    - `Local Sudo Privilege Escalation` (MITRE T1068)
    - `DNS Tunneling Data Exfiltration` (MITRE T1048)
- **LangGraph Multi-Agent Workflows**:
  - **Triage Agent**: Evaluates incoming telemetry bursts, assesses false-positive probability, and assigns MITRE ATT&CK classifications.
  - **Investigation Agent**: Queries embedded FAISS vector store, correlates event timelines, and produces ranked competing hypotheses.
  - **Response Recommendation Agent**: Synthesizes NIST SP 800-61r2 containment, eradication, and recovery steps.
- **Mandatory Human-in-the-Loop Review Gate**:
  - All automated mitigation plans require explicit human analyst authorization before being marked approved.
- **Multi-Provider LLM Gateway (LiteLLM)**:
  - Configure **OpenRouter, Groq, OpenAI, NVIDIA NIM, Ollama** or the offline engine from **Settings > AI Models** (`/settings`).
  - Model browser filtered per provider with cost per 1M tokens, context window, capability tags (JSON, Tools, Reasoning, Vision, Long ctx, Fast), and curated free and low-cost picks.
  - Optional live catalog refresh from the provider (OpenRouter live pricing included).
  - Masked API key input with show/hide toggle; keys are Fernet-encrypted at rest and only ever displayed masked.
  - One-click **Save & Test**: sends a live probe completion, then saves and activates only on success, reporting latency and the masked key.
  - Automatic fallback to the offline heuristic engine, with a circuit breaker, if a provider fails.
- **Interactive SOC AI Assistant**:
  - Conversational investigation chat with grounded citations linked directly to indexed NIST playbooks and MITRE guidance.
- **Enterprise Design System**:
  - macOS-inspired dark graphite default theme with high information density, tabular figures, and zero emojis.

---

## 3. Technology Stack

### Frontend
- **React 19** with strict TypeScript
- **Vite 6** & **Tailwind CSS v4**
- **Lucide React** SVG iconography
- **Motion for React** (`framer-motion`)
- **TanStack Query v5** & **TanStack Table v8**
- **Zustand** state stores
- **Apache ECharts** (`echarts-for-react`)

### Backend
- **Python 3.12** & **FastAPI**
- **SQLAlchemy 2** (Async asyncpg engine) & **Alembic**
- **PostgreSQL 16**
- **Redis 7** (Event pub/sub & task broker)
- **Celery 5** & **Celery Beat**
- **Argon2id** password hashing (`passlib`) & **JWT** access tokens
- **FAISS** embedded vector search & **LiteLLM** / **LangGraph**

---

## 4. Quickstart — Single Command Launch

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
3. Idempotently bootstrap the initial administrator user and seed cybersecurity playbooks into FAISS (`bootstrap_admin` service).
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

### Default Administrator Credentials:
- **URL**: `http://localhost:8080/login`
- **Username**: `admin`
- **Password**: `AdminSecurePassword2026!` (Configurable in `.env`)

---

## 5. API Documentation

Interactive Swagger and OpenAPI specifications are available once the backend is running:
- **Swagger UI**: `http://localhost:8080/api/docs`
- **ReDoc**: `http://localhost:8080/api/redoc`
- **Health Endpoint**: `http://localhost:8080/health`

---

## 6. Testing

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

## 7. Architecture & Deliverables

- Detailed system architecture: [`architecture.md`](architecture.md)
- Multi-agent specifications: [`agents.md`](agents.md)
- Living document of done & verification log: [`DOCUMENT_OF_DONE.md`](DOCUMENT_OF_DONE.md)
- Skill instruction packs: [`skills/`](skills/) (including [`sentrix-llm-providers`](skills/sentrix-llm-providers/SKILL.md))

