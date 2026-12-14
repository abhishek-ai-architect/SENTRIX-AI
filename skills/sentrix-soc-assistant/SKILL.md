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
  - Queries local FAISS vector store for relevant playbook rules and threat intelligence.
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
