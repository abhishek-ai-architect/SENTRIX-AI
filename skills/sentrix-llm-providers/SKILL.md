---
name: sentrix-llm-providers
description: "How SENTRIX AI routes LLM inference through LiteLLM across OpenRouter, Groq, OpenAI, NVIDIA NIM and Ollama: adding providers or models, curating free and low-cost models, key security rules, and testing the Settings > AI Models Save & Test flow."
---

# SENTRIX AI Multi-Provider LLM Gateway

## 1. Where Things Live
| Concern | File |
|---|---|
| Provider and model catalog (cost, context, capabilities, recommended) | `backend/app/llm/catalog.py` |
| Active-provider resolution, LiteLLM call, error sanitising, circuit breaker | `backend/app/llm/runtime.py` |
| Save & Test, delete, live model discovery | `backend/app/llm/service.py` |
| REST endpoints (`/api/v1/llm/*`) | `backend/app/llm/router.py` |
| Key encryption and masking | `backend/app/llm/crypto.py` |
| Persistence | `backend/app/models/llm_config.py`, migration `0002_llm_provider_configs` |
| Agent-facing facade with heuristic fallback | `backend/app/ai/llm_client.py` |
| Settings UI | `frontend/src/features/settings/AiModelSettingsPage.tsx`, `frontend/src/features/settings/llm/*` |

## 2. Adding a Model
1. Add a `ModelSpec(id, name, context_window, input_cost_per_m, output_cost_per_m, tier, capabilities, recommended, description)` to the provider in `catalog.py`.
2. `id` is the provider-native ID **without** the LiteLLM prefix (for example `openai/gpt-oss-120b` for Groq; the runtime builds `groq/openai/gpt-oss-120b`).
3. Prices are USD per 1M tokens. `tier` must match cost: `free` (0), `budget` (< $0.50 input), `standard` (< $2), `premium` (>= $2).
4. Only tag `json_mode` if the model honours `response_format={"type":"json_object"}`. Untagged catalogued models are called without it, and the client extracts JSON from the text.
5. Mark at most 2 to 3 models per provider `recommended=True`, favouring free or budget models with `json_mode`.
6. Verify pricing against the live source (OpenRouter: `GET https://openrouter.ai/api/v1/models`; NVIDIA: `GET https://integrate.api.nvidia.com/v1/models`) and note the date in the module docstring.

## 3. Adding a Provider
1. Confirm LiteLLM resolves the prefix: `litellm.get_llm_provider("<prefix>/<model>")`.
2. Append a `ProviderSpec` (set `requires_api_key`, `api_key_placeholder`, `api_key_url`, `supports_live_catalog`, `free_tier_note`).
3. Add the env-var fallback to `_ENV_KEY_MAP` in `runtime.py` and to `Settings` in `core/config.py`, `.env.example` and `compose.yaml` (backend and celery_worker).
4. If it exposes a model list, add a branch to `LLMConfigService.fetch_live_models` / `_parse_live_models`.
5. Add the provider's key prefix to the redaction regexes in `runtime._sanitize` if it is not `sk-`, `gsk_` or `nvapi-`.

## 4. Security Rules (Non-Negotiable)
- Never log, return or persist a plaintext key. Store via `encrypt_secret`, display via `mask_secret`.
- Save & Test must persist **only after a successful probe**. A failed probe must not overwrite a working key.
- Never accept a custom `base_url` for a cloud provider (key exfiltration risk). Only `base_url_configurable` providers (Ollama) may set it, and it must be absolute `http(s)`.
- Write endpoints require `get_current_admin`. Read endpoints expose masked keys only.
- Every configuration change writes an `audit_logs` row with the masked key only.

## 5. Resilience Contract
- Agents must never hard-fail on provider errors: `LLMClient.generate_response` falls back to the heuristic engine.
- Hard failures (`CONNECTION`, `AUTHENTICATION`, `TIMEOUT`, `MODEL_NOT_FOUND`) trip a 60s circuit breaker. `RATE_LIMITED` does not.
- Calls use `httpx.Timeout(LLM_REQUEST_TIMEOUT_SECONDS, connect=LLM_CONNECT_TIMEOUT_SECONDS)` and `num_retries=0`.
- Human-in-the-loop is unchanged: model output never auto-approves a response plan.

## 6. Testing
- Unit: `pytest tests/test_llm_providers.py` (catalog integrity, crypto and masking, JSON extraction, fallback, breaker, error redaction, live-catalog parsing).
- Frontend: `npm test` (`tests/llmSettings.test.tsx`: key visibility toggle, tier and capability filters, cost formatting).
- Success path without cloud keys: run an Ollama-compatible stub on `sentrix_network`, Save & Test provider `ollama` with `base_url=http://<stub>:11434`, then `POST /api/v1/agents/investigate` and confirm `model_used=ollama/<model>`.
- Failure path: Save & Test each cloud provider with an invalid key and expect `success=false`, `error_kind=AUTHENTICATION`, a masked key in the response, and nothing persisted.
