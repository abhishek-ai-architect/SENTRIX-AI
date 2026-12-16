---
name: sentrix-soc-assistant
description: "Cybersecurity SOC operations, incident triage, LangGraph multi-agent workflows, and RAG knowledge retrieval guidelines."
---

# SENTRIX AI SOC Assistant Domain Guidelines

## 1. Simulated Environment Disclaimers
- Always disclose that SENTRIX AI is operating within a simulated cybersecurity environment.
- Never state or imply that real physical hosts or external enterprise networks are being commanded or altered.
- All actions (isolation, blocking, remediation) are recorded as simulated mitigation plans requiring human authorization.

## 2. Agentic Workflow Architecture (LangGraph)
- **Triage Agent**:
  - Classifies incoming alerts based on frequency, signature, and source/destination context.
  - Maps indicators to MITRE ATT&CK tactics (e.g., Initial Access, Persistence, Defense Evasion, Exfiltration).
  - Assigns initial incident severity (CRITICAL, HIGH, MEDIUM, LOW, INFO).
- **Investigation Agent**:
  - Queries the Graph RAG knowledge base (`retrieve(query, mode="mix")`) for relevant playbook rules and threat intelligence.
  - Correlates timeline events, IPs, hostnames, and known attack patterns.
  - Builds structured investigative hypotheses with cited evidence and identified gaps.
- **Response Recommendation Agent**:
  - Proposes response actions (Containment, Eradication, Recovery, Post-Incident Review).
  - Enforces mandatory Human-in-the-Loop review before any recommendation is marked Approved.

## 3. Strict Truthfulness and Grounding
- Never hallucinate non-existent indicators or false confidence scores.
- When threat intelligence or log context is ambiguous, explicitly state missing telemetry.


## 4. Model Routing & Provenance
- Agent and assistant inference is routed through LiteLLM to the provider an administrator activated in **Settings > AI Models** (OpenRouter, Groq, OpenAI, NVIDIA NIM, Ollama), falling back to the offline heuristic engine. See `skills/sentrix-llm-providers/SKILL.md`.
- Agent prompts must keep demanding strict JSON matching the schemas in `agents.md`. Prefer models tagged `json_mode` for agent workloads.
- Always surface which model produced an analysis (`agent_runs.model_used`, `chat_messages.model`). Never present heuristic-engine output as if it came from a cloud LLM.

## 5. Generative, Interactive Answers (`app/assistant/blocks.py`)
The SOC Assistant answers with a short streamed text plus **UI blocks**, not one markdown wall. The model writes two parts:
the answer as markdown (streamed to the analyst token by token), then a line `@@BLOCKS@@` and one JSON object
`{"blocks": [...], "follow_ups": ["2-3 next questions, at most 8 words each"]}` (`blocks.MARK`, `blocks.split_answer`).
A model that answers with a plain JSON object still works (its first text block is streamed).

| Block | Use it for | Data |
|---|---|---|
| `text` | The streamed answer (≤ ~60 words, 2-3 sentences) | model |
| `callout` | Only a specific, urgent risk in this SOC (`tone`: danger, warning). Approval/"simulated" disclaimers are dropped by `sanitize()` | model |
| `stats` | Up to 4 headline numbers | model, from the live context only |
| `steps` | A procedure: at most 5 steps (`title`, one-line `detail`, optional `tag` such as Containment) | model |
| `table` | Only a comparison the analyst asked for (≤ 10 rows) | model |
| `evidence` | The key log lines of one incident (`incident`, `limit` ≤ 5): lines where a learned detection matched, highlighted, plus a link to the full attack report | **server** fills the lines |
| `chart` | `chart` (bar, line, area, pie) + `metric` (`incidents_over_time`, `incidents_by_severity`, `incidents_by_threat`, `top_sources`) + `range` (`since_hours`, or `from`/`to` dates) | **server** fills the series |
| `incidents` | A filter (`severity`, `status`, `threat`, `since_hours` or `from`/`to`, `limit`) | **server** fills the rows |
| `threats` | Learned attacks, optionally one `key` | **server** fills the cards |
| `question` | A clarifying question (`id`, `prompt`, `kind`: `single`, `multi`, `date`, `date_range`, `time`, `datetime`, `text`; `options`; `allow_other`) | model |
| `actions` | Follow-up `prompt` chips or in-app `link`s (whitelisted routes only) | model |

Rules:
- **To the point.** First sentence = the answer (decision, number, incident ID, cause or action). No preamble, headings, closing summaries or generic caveats ("requires approval", "simulated", "it depends"): the UI already marks response actions as needing approval. Back the answer with 1-3 facts; log evidence goes in one `evidence` block, never raw logs or every incident. At most 2 blocks besides `actions`/`question`; an `incidents` block only when a list was asked for. The server enforces it where models drift: it drops an "Evidence" section from the text when the evidence block shows it, drops text bullets that repeat the incident table, turns headings into bold, and writes a one-line lead when the model returned only blocks.
- **Never invent data.** Incident rows, chart series and threat cards come from the database (`resolve()`); the model only chooses the filter or metric. Numbers in `stats` and `text` must come from the live SOC context in the prompt.
- **Ask before guessing.** If the request is ambiguous (which incident, what time window, which threat), reply with a short `text` plus one `question` block with concrete options from the live context. Time windows use `date_range`; "when" questions use `date` or `time`. Ask one question at a time, with at most one short text block.
- **Answers come back structured.** The UI sends the choice as a normal user message plus `answers: {question_id: value}` and `reply_to: <assistant message id>` (stored in `chat_messages.meta`). The assistant must use the answer and not ask the same question again.
- Times are UTC. Say when the latest incidents happened.
- **Live SOC context** (`app/assistant/context.py`) is added to every prompt: open and recent incidents (first and last seen, source, threat, report link), learned attacks (when they were learned, from which document, detections, hits, last detection, incident count, peak hour UTC, whether they can be simulated), and the severity, source and threat breakdowns.
- `sanitize()` drops unknown block types, invalid enums, oversized tables and non-whitelisted links. A reply with no valid block falls back to the deterministic `compose_offline()` composer. The same composer answers when no LLM is active, so status, incident, learned-attack and date questions still get charts, tables and clarifying questions offline.
- `content` keeps a markdown rendering of the blocks (`to_markdown`) for search, export and old clients.
- **Streaming** (`POST /api/v1/assistant/sessions/{id}/messages/stream`, NDJSON): `start` (the user message), `status` (reading SOC data, searching the knowledge graph, writing, thinking), `delta` (answer text as it is written), `blocks` (the data blocks, filled from the database), `done` (the saved message) or `error`. The question and answer are saved together at the end; the UI has a Stop button (nothing is saved). The non-streaming `POST .../messages` returns the same message.
- **Semantic cache** (`app/assistant/cache.py`, Redis with an in-process fallback): a self-contained question with the same meaning as one answered recently is served from the cache (local Granite embeddings, cosine ≥ 0.88) if its key terms match exactly (severity, time window, numbers, incident/MITRE/CVE IDs, IPs, threat keys, the kind of action such as detect vs contain, the attack named, negation) and the SOC state is unchanged (fingerprint of indexed documents, threats, active detections and, for live questions, incidents). Data blocks are stored unresolved and re-filled on every serve, so tables and evidence stay live. Follow-ups that refer back to the conversation ("block it", "the second one") and answers to question blocks are never cached. Live answers expire after 15 min, knowledge answers after 12 h. Cached messages carry `meta.cached`, `similarity` and `cached_question`; the model label ends with "· cached".
- Response actions stay recommendations: anything that would change a system is simulated and needs an analyst's approval. The answer does not repeat this; the UI and the approval gate enforce it.
