# SENTRIX AI — Multi-Agent Architecture & LangGraph Specification

## 1. Overview of Autonomous Agents in SENTRIX AI

In SENTRIX AI, autonomous agent workflows are orchestrated via **LangGraph**. The platform enforces bounded, deterministic, and auditable pipelines where each agent operates with distinct responsibility boundaries and structured JSON schema outputs.

> [!IMPORTANT]
> **Human-in-the-Loop Requirement**: SENTRIX AI operates strictly under human oversight. Automated response recommendations (such as firewall isolation, credential resets, or endpoint quarantines) are classified as simulated mitigation plans and require explicit human analyst authorization before being marked approved.

```text
Incoming Security Alert / Batch
              │
              ▼
    ┌────────────────────┐
    │    Triage Agent    │
    │  - De-duplicate    │
    │  - Severity Score  │
    │  - MITRE Mapping   │
    └─────────┬──────────┘
              │ [Incident Created / Escalated]
              ▼
    ┌────────────────────┐      ┌─────────────────────────────┐
    │Investigation Agent │<────>│ Graph RAG Knowledge Base    │
    │  - Timeline Corr.  │      │ - MITRE Techniques          │
    │  - Evidence Gather │      │ - Curated Playbooks         │
    │  - Hypothesis Gen. │      │ - Threat Intel Feeds        │
    └─────────┬──────────┘      └─────────────────────────────┘
              │ [Investigative Dossier]
              ▼
    ┌────────────────────┐
    │  Response Agent    │
    │  - Containment     │
    │  - Eradication     │
    │  - Recovery Steps  │
    └─────────┬──────────┘
              │
              ▼
    ┌──────────────────────────────────────────────┐
    │      Human Analyst Authorization Gate        │
    │ [Approve Plan] [Modify Plan] [Reject Plan]   │
    └──────────────────────────────────────────────┘
```

---

## 2. Agent Specifications

### 2.1 Triage Agent
- **Purpose**: Rapidly assess incoming raw security events, suppress false positives, assign severity, and synthesize an incident draft.
- **Trigger**: New security event stream exceeding rule thresholds or manual triage request.
- **Tools**:
  - `query_event_history`: Looks up historical frequency of similar signature matches from the source IP.
  - `calculate_risk_score`: Heuristic baseline combining event volume, target asset criticality, and signature severity.
- **Output Schema**:
  ```json
  {
    "severity": "CRITICAL | HIGH | MEDIUM | LOW | INFO",
    "attack_category": "INITIAL_ACCESS | CREDENTIAL_ACCESS | PERSISTENCE | ...",
    "mitre_technique_id": "T1110.001",
    "confidence_score": 0.94,
    "triage_summary": "High volume of failed SSH login attempts detected against production bastion host (10.0.1.15). Pattern is consistent with credential stuffing.",
    "escalate_to_incident": true
  }
  ```

### 2.2 Investigation Agent
- **Purpose**: Deep-dive analysis of an active incident. Correlates multi-source telemetry, formulates competing hypotheses, and retrieves relevant defensive playbooks.
- **Trigger**: Incident status enters `INVESTIGATING` or analyst clicks "Run AI Investigation".
- **Tools**:
  - `search_rag_knowledge`: LightRAG-style `mix` retrieval over the knowledge base (chunk vectors + entity/relation knowledge graph) containing MITRE ATT&CK techniques, defensive playbooks and analyst-uploaded threat research and findings. Returns grounding chunks plus a compact `Entities` / `Relationships` context block that is added to the prompt.
  - `correlate_ip_reputation`: Checks simulated threat intelligence indicators for known adversary infrastructure.
  - `aggregate_event_timeline`: Builds an ordered forensic timeline of related events within the target time window.
- **Output Schema**:
  ```json
  {
    "hypotheses": [
      {
        "rank": 1,
        "title": "Automated brute-force attack succeeded with weak credentials",
        "confidence": 0.88,
        "supporting_evidence": ["120 failed auth attempts followed by 1 successful session", "Outbound beacon initiated 45s later"],
        "contradictory_evidence": []
      }
    ],
    "rag_citations": [
      {
        "document_id": "doc_mitre_t1110",
        "title": "MITRE ATT&CK T1110: Brute Force",
        "relevance_score": 0.92
      }
    ],
    "investigation_notes": "Forensic timeline confirms initial ingress via port 22...",
    "identified_gaps": ["Flow logs for VPC subnet 10.0.2.0/24 were disabled during event"]
  }
  ```

### 2.3 Response Recommendation Agent
- **Purpose**: Formulate structured, actionable containment, eradication, and recovery recommendations aligned with NIST SP 800-61r2.
- **Trigger**: Investigation completed with verified threat hypotheses.
- **Output Schema**:
  ```json
  {
    "containment_steps": [
      {
        "step": 1,
        "action": "SIMULATED_FIREWALL_BLOCK",
        "target": "198.51.100.42",
        "description": "Block adversarial source IP at edge firewall (simulated rule update)",
        "risk_level": "LOW",
        "requires_human_approval": true
      }
    ],
    "eradication_steps": [
      {
        "step": 2,
        "action": "REVOKE_SESSION",
        "target": "user_svc_deploy",
        "description": "Terminate active SSH sessions and rotate deploy key pair",
        "risk_level": "MEDIUM",
        "requires_human_approval": true
      }
    ],
    "recovery_steps": [
      {
        "step": 3,
        "action": "VERIFY_INTEGRITY",
        "target": "host_bastion_01",
        "description": "Scan system binaries against golden checksum manifest",
        "risk_level": "LOW",
        "requires_human_approval": true
      }
    ],
    "overall_impact_assessment": "Minimal service disruption; target is an ingress jump box."
  }
  ```

---

## 3. LangGraph Workflow Implementation Details

The agents are implemented in Python using LangGraph StateGraph:
- `InvestigationState` TypedDict holds:
  - `incident_id`: string
  - `events`: List[SecurityEvent]
  - `triage_result`: Optional[TriageResult]
  - `rag_context`: List[RetrievedChunk]
  - `investigation_result`: Optional[InvestigationResult]
  - `response_plan`: Optional[ResponsePlan]
  - `current_step`: string
  - `errors`: List[str]

### Model Routing (LiteLLM Multi-Provider Gateway)
Every agent node calls `LLMClient.generate_response(system_prompt, user_prompt, json_mode=True)`. The client resolves the **active provider** configured by an administrator in **Settings > AI Models**, then calls it through LiteLLM:

| Provider | LiteLLM prefix | Free option | Recommended models (Dec 2026) |
|---|---|---|---|
| OpenRouter | `openrouter/` | `:free` models (rate-limited) | `google/gemma-4-31b-it:free`, `nvidia/nemotron-3.5-super-vl:free`, `qwen/qwen3.7-flash` ($0.03/$0.13), `deepseek/deepseek-v4.1-flash`, `openai/gpt-6-luna` |
| Groq | `groq/` | Free developer tier | `openai/gpt-oss-20b` ($0.075/$0.30), `openai/gpt-oss-120b` ($0.15/$0.60) |
| OpenAI | `openai/` | None | `gpt-6-luna` ($0.10/$0.50), `gpt-6.1-terra` ($1/$5) |
| NVIDIA NIM | `nvidia_nim/` | Free dev endpoints | `nvidia/nemotron-3.5-super-vl-120b-a12b`, `nvidia/nemotron-3-ultra-550b-a55b` |
| DeepSeek | `deepseek/` | None (off-peak discount) | `deepseek-v4-flash` ($0.14/$0.28), `deepseek-v4-pro`; any OpenAI-compatible DeepSeek host via its endpoint URL |
| Ollama | `ollama_chat/` | Local (free) | `qwen3:8b`, `gpt-oss:20b` |
| Offline engine | n/a | Always | `sentrix-heuristic-v1` |

Prices are USD per 1M input/output tokens. For agent workloads, prefer models tagged `json_mode`: the client requests `response_format=json_object` when supported, and otherwise extracts the first JSON object from the completion. The SOC Assistant streams its answer instead: a short, to-the-point markdown answer (token by token, NDJSON), then UI blocks (stats, charts, incident tables, key log evidence, learned-attack cards, steps, clarifying questions) whose data the server fills from the database. Repeated questions with the same meaning are served from a semantic cache (local embeddings plus an exact match on severity, time window, IDs and intent, invalidated when the SOC state changes); see `skills/sentrix-soc-assistant/SKILL.md` section 5 and `architecture.md` section 10.8.

The provider-qualified model label (for example `openrouter/google/gemma-4-31b-it:free`) is persisted on `agent_runs.model_used` and `chat_messages.model` for auditability.

### Fallback & Offline Resilience
When no provider is active (or no API key is available), or a provider call fails (unreachable, key rejected, model missing, timeout, non-JSON output), SENTRIX AI falls back to its deterministic rule-based heuristic engine. That engine executes the full graph, retrieves matching knowledge-graph chunks, and produces grounded, schema-valid triage, investigation and response results without failing. A 60-second circuit breaker skips a provider after a hard failure, so the remaining agent nodes fall back immediately, and a 6-second connect timeout bounds the cost of an unreachable endpoint.


### Learned Detections (threat-pattern learning)
Training a document also distils **detection logic** from it (`app/learning/`): log signatures, IOCs, per-source thresholds and "what to watch" guidance, each validated against known-good traffic before it goes live. Active patterns run on every web-log record and ingested event. The Triage and Investigation agents receive `learned_detections` (the patterns that fired, with their confidence) and a `watchlist` for the incident's technique; outstanding watch items become `identified_gaps`. Analyst verdicts (`POST /incidents/{id}/verdict`) raise or lower each pattern's confidence, and repeat false positives are auto-suppressed. Both simulators (`/logs` traffic simulator and `/simulator`) offer only attacks SENTRIX has learned; training a document unlocks its attack, and deleting it switches the attack off. Learning changes detection only: response actions still require human authorization. See `architecture.md` sections 10.5 and 10.6.

### Threat Emulation Lab (template-first attack simulations)
Threats are data, not code: the `threats` table holds the catalogue (seeded from `app/threats/seed/`, plus threats the AI learns). During training a fourth pipeline runs (`app/emulation/pipeline.py`, LangGraph):

```text
Threat Analyst ─► Detections (validated, live automatically) ─► Template emulation ─► Verifier ─► approval gate ─► simulators
 (new techniques                                                 (one probe per        (sandbox run, schema,
  become threats)                                                 detection, ~0.2 s)    detection recall ≥ 50%)
```

- **Template first, so training is fast and predictable**: `app/emulation/template.py` turns each active detection into a probe that is proven to match it (the IOC itself, or evidence text the regex matches, or an example generated from the regex) and writes a `generate(ctx)` that replays the probes from one attacker. Training makes no LLM call for emulations: one emulation per threat, built and verified in well under a second; threats without detections are skipped and logged. The AI judge is skipped for template code.
- **AI only on request, and bounded**: *Rebuild with AI* and *AI rewrite* use the Emulation Engineer, with `EMULATION_MAX_ATTEMPTS=2` and a wall-clock budget of `EMULATION_AI_BUDGET_SECONDS=90` for the whole run. When the model fails or runs out of time, a rebuild falls back to the template, so it always ends with a verified emulation or a clear failure.
- **Emulation code** is a `generate(ctx)` module that only yields synthetic lab telemetry through a small SDK (`ctx.web`, `ctx.event`, `ctx.attacker_ip`, ...). It never sends traffic. It runs in the `sandbox` container: AST allow-list policy, restricted builtins and imports, rlimits (CPU, memory, no files, no processes), read-only, non-root, no capabilities, internal network only.
- **Human-in-the-loop**: a verified version is `AWAITING_APPROVAL`; only an administrator's approval publishes it (the previous version is retired). Simulators run approved versions only. Administrators can edit code by hand (verified once, never auto-rewritten) or ask the AI to rewrite it from a short instruction; the rewrite agent gathers the threat profile, detections, current code and last results itself.
- UI: `/knowledge/detections` → *Threats & emulations* (profile, detections, code, sandbox run, verification, approve/reject, rewrite). The training pipeline is shown on each knowledge document. API: `/api/v1/threats`, `/api/v1/emulations/{id}/run|rewrite|approve|reject`.
- **Agent Floor** (`/knowledge/agents`): a live 3D office where the four agents act out each pipeline run as it happens (or replay a past run): reading the document, pinning threats on the board, writing detections and code, handing work over, running the sandbox, stamping verdicts, and bringing verified emulations to the approval tray. Between runs the team works the live `/logs` feed like a SOC: monitoring at their desks, a stand-up when logs are idle (a conversation about the latest incidents, their alert emails and newly learned threats), and an alert-and-triage routine when a learned detection fires. A *Follow* camera films every attack and training run step by step, with a live label (what is happening, what is on screen, and a step tracker); the office holds each reaction until the camera is there to show it. When an alert e-mail goes out (Settings > Email Notifications: severity rules with per-threat overrides; CRITICAL/HIGH immediately, MEDIUM after repeated detections by default; sent by the dedicated `celery_notifications` worker), the Threat Analyst writes the attack report and the Judge reviews it and posts it at the *Email outbox*; a bounced e-mail comes back out of the slot. A red-team attacker character runs the learned threats you *Simulate* from the floor (approved, sandboxed emulations that produce synthetic telemetry only; web emulations stream into the `/logs` feed, event emulations go through the event simulator and are replayed into the floor's feed). Training dedupes threats by technique and name, so a renamed variant of a known threat only adds evidence. Pipeline steps carry structured `data` (checks, code preview, counts, admin instruction) for this view. See `architecture.md` section 10.7.

### Live AI Investigation
*Run AI Investigation* on an incident streams the three agents live (`POST /api/v1/agents/investigate/stream`, NDJSON): each stage and its reasoning lines appear in a modal, followed by an attack report (summary, narrative, attacker profile, timeline, indicators, hypotheses, MITRE mapping, impact, root cause, simulated response plan, recommendations). Agents always use the model configured in **Settings > AI Models**; there is no per-run model choice. Without a model the offline engine writes a grounded report. Findings are saved to the incident and the run, and the report also appears in the PDF and Excel exports. See `architecture.md` section 10.9.

### Knowledge Retrieval (Graph RAG)
Agents and the SOC Assistant ground their prompts through `app.rag.retriever.retrieve(query, mode="mix")` (via the `FAISSVectorStore` compatibility facade). Only documents with `status = INDEXED` are retrievable: uploads saved as drafts are invisible to agents until an analyst starts training. Retrieval makes no LLM call (exact identifier matching + the local Granite embedding model), so it adds ~10 ms per agent node and works fully offline. Citations (`rag_context`, `chat_messages.citations`) reference the source document IDs and titles. See `architecture.md` section 10 and `skills/sentrix-rag-pipeline/SKILL.md`.
