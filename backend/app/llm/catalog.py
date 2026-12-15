"""
Curated LLM provider & model catalog for SENTRIX AI.

All providers are routed through LiteLLM (`litellm.acompletion`) using the
`<litellm_prefix>/<model_id>` convention, so adding a new provider is a matter
of appending a `ProviderSpec` here.

Pricing is USD per 1M tokens (input / output). Figures were verified on
2026-12-14 against the live OpenRouter catalog (https://openrouter.ai/api/v1/models,
which mirrors OpenAI list prices), Groq's published GroqCloud rates and the public
NVIDIA NIM catalog (https://integrate.api.nvidia.com/v1/models), and DeepSeek's
Models & Pricing page (https://api-docs.deepseek.com/quick_start/pricing). Free models churn
frequently — the settings page can pull the provider's live catalog to refresh them.

Capability tags:
  json_mode     - honours `response_format={"type": "json_object"}` (agents need strict JSON)
  tools         - native function / tool calling
  reasoning     - extended thinking / reasoning tokens
  vision        - image input
  long_context  - >= 256K token context window
  fast          - low-latency / high-throughput serving
"""
from dataclasses import asdict, dataclass, field
from typing import Dict, List, Optional

TIER_FREE = "free"          # $0 (rate-limited free tier / free endpoint)
TIER_BUDGET = "budget"      # < $0.50 per 1M input tokens
TIER_STANDARD = "standard"  # $0.50 - $1.99 per 1M input tokens
TIER_PREMIUM = "premium"    # >= $2 per 1M input tokens


@dataclass(frozen=True)
class ModelSpec:
    id: str
    name: str
    context_window: int
    input_cost_per_m: float
    output_cost_per_m: float
    tier: str
    capabilities: List[str] = field(default_factory=list)
    recommended: bool = False
    description: str = ""

    def to_dict(self) -> Dict:
        return asdict(self)


@dataclass(frozen=True)
class ProviderSpec:
    id: str
    name: str
    description: str
    litellm_prefix: Optional[str]
    requires_api_key: bool
    api_key_placeholder: str = ""
    api_key_url: str = ""
    default_base_url: Optional[str] = None
    base_url_configurable: bool = False
    supports_live_catalog: bool = False
    live_catalog_requires_key: bool = True
    free_tier_note: str = ""
    models: List[ModelSpec] = field(default_factory=list)

    def to_dict(self) -> Dict:
        data = asdict(self)
        data["models"] = [m.to_dict() for m in self.models]
        return data


def _tier_for(input_cost: float) -> str:
    if input_cost <= 0:
        return TIER_FREE
    if input_cost < 0.5:
        return TIER_BUDGET
    if input_cost < 2.0:
        return TIER_STANDARD
    return TIER_PREMIUM


MOCK_MODEL_ID = "sentrix-heuristic-v1"

PROVIDERS: List[ProviderSpec] = [
    ProviderSpec(
        id="mock",
        name="Offline Heuristic Engine",
        description="Deterministic, grounded rule-based engine. Zero network calls, zero cost, always available.",
        litellm_prefix=None,
        requires_api_key=False,
        free_tier_note="Built-in. No account or key required.",
        models=[
            ModelSpec(
                id=MOCK_MODEL_ID,
                name="SENTRIX Heuristic Engine v1",
                context_window=0,
                input_cost_per_m=0.0,
                output_cost_per_m=0.0,
                tier=TIER_FREE,
                capabilities=["json_mode", "fast"],
                recommended=True,
                description="Offline fallback that produces schema-valid triage, investigation and response JSON.",
            ),
        ],
    ),
    ProviderSpec(
        id="openrouter",
        name="OpenRouter",
        description="Unified gateway to 450+ models (OpenAI, Anthropic, Google, DeepSeek, Qwen, NVIDIA, Meta) with a rotating set of free models.",
        litellm_prefix="openrouter",
        requires_api_key=True,
        api_key_placeholder="sk-or-v1-...",
        api_key_url="https://openrouter.ai/keys",
        supports_live_catalog=True,
        live_catalog_requires_key=False,
        free_tier_note="':free' models cost $0 (about 50 requests/day; 1,000/day after a one-time $10 credit purchase).",
        models=[
            # --- Free ---
            ModelSpec("google/gemma-4-31b-it:free", "Google Gemma 4 31B (free)", 262144, 0, 0, TIER_FREE,
                      ["json_mode", "tools", "reasoning", "long_context"], True,
                      "Best all-round free model for strict-JSON agent output."),
            ModelSpec("nvidia/nemotron-3.5-super-vl:free", "NVIDIA Nemotron 3.5 Super VL (free)", 1000000, 0, 0, TIER_FREE,
                      ["json_mode", "tools", "reasoning", "vision", "long_context"], True,
                      "Free 1M-context multimodal model with structured outputs."),
            ModelSpec("meta/muse-ember-1.1:free", "Meta Muse Ember 1.1 (free)", 1048576, 0, 0, TIER_FREE,
                      ["json_mode", "tools", "reasoning", "long_context"], False,
                      "Free long-context generalist with structured outputs."),
            ModelSpec("nvidia/nemotron-3-ultra-550b-a55b:free", "NVIDIA Nemotron 3 Ultra 550B (free)", 1000000, 0, 0, TIER_FREE,
                      ["tools", "reasoning", "long_context"], False,
                      "Largest free model; strongest free reasoning for deep investigations."),
            ModelSpec("google/gemma-4-26b-a4b-it:free", "Google Gemma 4 26B A4B (free)", 262144, 0, 0, TIER_FREE,
                      ["json_mode", "tools", "reasoning", "long_context", "fast"], False,
                      "Sparse MoE (4B active): fast free option."),
            ModelSpec("nvidia/nemotron-3.5-lightning:free", "NVIDIA Nemotron 3.5 Lightning (free)", 1000000, 0, 0, TIER_FREE,
                      ["tools", "reasoning", "long_context", "fast"], False,
                      "Low-latency free model for quick triage."),
            # --- Budget ---
            ModelSpec("qwen/qwen3.7-flash", "Qwen3.7 Flash", 1000000, 0.03, 0.13, TIER_BUDGET,
                      ["json_mode", "tools", "reasoning", "vision", "long_context", "fast"], True,
                      "Cheapest capable paid model: ~$0.0002 per agent call."),
            ModelSpec("deepseek/deepseek-v4.1-flash", "DeepSeek V4.1 Flash", 1048576, 0.05, 0.48, TIER_BUDGET,
                      ["json_mode", "tools", "reasoning", "vision", "long_context"], True,
                      "Excellent price/performance for multi-step investigations."),
            ModelSpec("openai/gpt-6-luna", "OpenAI GPT-6 Luna", 1050000, 0.10, 0.50, TIER_BUDGET,
                      ["json_mode", "tools", "reasoning", "vision", "long_context"], True,
                      "OpenAI's most cost-efficient current model."),
            ModelSpec("anthropic/claude-haiku-5.5", "Anthropic Claude Haiku 5.5", 1000000, 0.10, 0.50, TIER_BUDGET,
                      ["json_mode", "tools", "reasoning", "vision", "long_context"], False,
                      "Fast, low-cost Claude with strong instruction following."),
            ModelSpec("google/gemini-2.5-flash-lite", "Google Gemini 2.5 Flash Lite", 1048576, 0.10, 0.40, TIER_BUDGET,
                      ["json_mode", "tools", "reasoning", "vision", "long_context", "fast"], False,
                      "Low-cost multimodal model with structured outputs."),
            ModelSpec("qwen/qwen3.7-plus", "Qwen3.7 Plus", 1000000, 0.221, 0.881, TIER_BUDGET,
                      ["json_mode", "tools", "reasoning", "vision", "long_context"], False,
                      "Stronger Qwen tier for complex hypothesis generation."),
            # --- Standard ---
            ModelSpec("meta-llama/llama-3.3-70b-instruct", "Meta Llama 3.3 70B Instruct", 131072, 0.59, 0.79, TIER_STANDARD,
                      ["json_mode", "tools"], False,
                      "Proven open-weights baseline (previous SENTRIX default)."),
            ModelSpec("mistralai/mistral-large-4-0", "Mistral Large 4", 1048576, 0.70, 2.10, TIER_STANDARD,
                      ["json_mode", "tools", "reasoning", "vision", "long_context"], False,
                      "EU-hosted frontier-class model."),
            ModelSpec("deepseek/deepseek-v4-pro", "DeepSeek V4 Pro", 1048576, 0.888, 1.507, TIER_STANDARD,
                      ["json_mode", "tools", "reasoning", "long_context"], False,
                      "High-end reasoning at a mid-range price."),
            ModelSpec("openai/gpt-6.1-terra", "OpenAI GPT-6.1 Terra", 1050000, 1.00, 5.00, TIER_STANDARD,
                      ["json_mode", "tools", "reasoning", "vision", "long_context"], False,
                      "Balanced OpenAI flagship tier."),
            # --- Premium ---
            ModelSpec("openai/gpt-6.2-sol", "OpenAI GPT-6.2 Sol", 1050000, 2.00, 10.00, TIER_PREMIUM,
                      ["json_mode", "tools", "reasoning", "vision", "long_context"], False,
                      "Top-tier reasoning for critical incident analysis."),
        ],
    ),
    ProviderSpec(
        id="groq",
        name="Groq",
        description="LPU-accelerated inference: very fast token throughput for open-weights models.",
        litellm_prefix="groq",
        requires_api_key=True,
        api_key_placeholder="gsk_...",
        api_key_url="https://console.groq.com/keys",
        supports_live_catalog=True,
        live_catalog_requires_key=True,
        free_tier_note="Free developer tier on every model (rate-limited per minute and per day; no card required).",
        models=[
            ModelSpec("openai/gpt-oss-20b", "OpenAI GPT-OSS 20B", 131072, 0.075, 0.30, TIER_BUDGET,
                      ["json_mode", "tools", "reasoning", "fast"], True,
                      "Cheapest Groq model; extremely fast triage."),
            ModelSpec("openai/gpt-oss-120b", "OpenAI GPT-OSS 120B", 131072, 0.15, 0.60, TIER_BUDGET,
                      ["json_mode", "tools", "reasoning", "fast"], True,
                      "Best Groq quality/cost balance for investigations."),
            ModelSpec("qwen/qwen3.8-27b", "Qwen3.8 27B", 131072, 0.80, 4.00, TIER_STANDARD,
                      ["json_mode", "tools", "reasoning", "vision"], False,
                      "Multimodal reasoning model. Confirm availability via the live catalog."),
            ModelSpec("llama-3.3-70b-versatile", "Meta Llama 3.3 70B Versatile", 131072, 0.59, 0.79, TIER_STANDARD,
                      ["json_mode", "tools", "fast"], False,
                      "Legacy Llama tier. Some accounts now need sales access."),
            ModelSpec("llama-3.1-8b-instant", "Meta Llama 3.1 8B Instant", 131072, 0.05, 0.08, TIER_BUDGET,
                      ["json_mode", "tools", "fast"], False,
                      "Tiny, instant model. Some accounts now need sales access."),
        ],
    ),
    ProviderSpec(
        id="openai",
        name="OpenAI",
        description="Direct OpenAI API access (GPT-6 and GPT-5.x families).",
        litellm_prefix="openai",
        requires_api_key=True,
        api_key_placeholder="sk-proj-...",
        api_key_url="https://platform.openai.com/api-keys",
        supports_live_catalog=True,
        live_catalog_requires_key=True,
        free_tier_note="No free tier: pay-as-you-go. GPT-6 Luna is the lowest-cost current model.",
        models=[
            ModelSpec("gpt-6-luna", "GPT-6 Luna", 1050000, 0.10, 0.50, TIER_BUDGET,
                      ["json_mode", "tools", "reasoning", "vision", "long_context", "fast"], True,
                      "Recommended: cheapest current-gen OpenAI model."),
            ModelSpec("gpt-5.4-nano", "GPT-5.4 Nano", 400000, 0.20, 1.25, TIER_BUDGET,
                      ["json_mode", "tools", "reasoning", "vision", "long_context", "fast"], False,
                      "Small, fast GPT-5.4 tier."),
            ModelSpec("gpt-5-mini", "GPT-5 Mini", 400000, 0.25, 2.00, TIER_BUDGET,
                      ["json_mode", "tools", "reasoning", "vision", "long_context"], False,
                      "Mature low-cost reasoning model."),
            ModelSpec("gpt-5.4-mini", "GPT-5.4 Mini", 400000, 0.75, 4.50, TIER_STANDARD,
                      ["json_mode", "tools", "reasoning", "vision", "long_context"], False,
                      "Stronger mini tier for complex investigations."),
            ModelSpec("gpt-6.1-terra", "GPT-6.1 Terra", 1050000, 1.00, 5.00, TIER_STANDARD,
                      ["json_mode", "tools", "reasoning", "vision", "long_context"], True,
                      "Balanced flagship for production SOC workloads."),
            ModelSpec("gpt-6.2-sol", "GPT-6.2 Sol", 1050000, 2.00, 10.00, TIER_PREMIUM,
                      ["json_mode", "tools", "reasoning", "vision", "long_context"], False,
                      "Highest-accuracy tier for critical incidents."),
        ],
    ),
    ProviderSpec(
        id="nvidia_nim",
        name="NVIDIA NIM",
        description="NVIDIA-hosted NIM microservices (build.nvidia.com): Nemotron and partner models via an OpenAI-compatible API.",
        litellm_prefix="nvidia_nim",
        requires_api_key=True,
        api_key_placeholder="nvapi-...",
        api_key_url="https://build.nvidia.com/settings/api-keys",
        default_base_url="https://integrate.api.nvidia.com/v1",
        supports_live_catalog=True,
        live_catalog_requires_key=False,
        free_tier_note="Free serverless endpoints for development and prototyping (rate-limited, needs an NVIDIA Developer account).",
        models=[
            ModelSpec("nvidia/nemotron-3.5-super-vl-120b-a12b", "Nemotron 3.5 Super VL 120B", 1000000, 0, 0, TIER_FREE,
                      ["json_mode", "tools", "reasoning", "vision", "long_context"], True,
                      "Recommended: strong multimodal reasoning on the free dev tier."),
            ModelSpec("nvidia/nemotron-3-ultra-550b-a55b", "Nemotron 3 Ultra 550B", 1000000, 0, 0, TIER_FREE,
                      ["tools", "reasoning", "long_context"], True,
                      "NVIDIA's largest open model for deep reasoning."),
            ModelSpec("nvidia/nemotron-3.5-lightning-30b-a3b", "Nemotron 3.5 Lightning 30B", 1000000, 0, 0, TIER_FREE,
                      ["tools", "reasoning", "long_context", "fast"], False,
                      "Low-latency MoE (3B active)."),
            ModelSpec("moonshotai/kimi-k3.1-pro", "Moonshot Kimi K3.1 Pro", 262144, 0, 0, TIER_FREE,
                      ["json_mode", "tools", "reasoning", "long_context"], False,
                      "Agentic, tool-heavy workflows."),
            ModelSpec("mistralai/mistral-large-4-1t-a52b", "Mistral Large 4 (1T)", 262144, 0, 0, TIER_FREE,
                      ["json_mode", "tools", "reasoning", "long_context"], False,
                      "Frontier-class open MoE."),
            ModelSpec("z-ai/glm-5.3-flash", "Z.ai GLM 5.3 Flash", 131072, 0, 0, TIER_FREE,
                      ["json_mode", "tools", "fast"], False,
                      "Fast general-purpose model."),
            ModelSpec("google/gemma-3-12b-it", "Google Gemma 3 12B", 131072, 0, 0, TIER_FREE,
                      ["json_mode", "fast"], False,
                      "Lightweight open model."),
        ],
    ),
    ProviderSpec(
        id="deepseek",
        name="DeepSeek",
        description="DeepSeek V4 models through the official DeepSeek API, or any OpenAI-compatible host that serves DeepSeek models (set its endpoint URL).",
        litellm_prefix="deepseek",
        requires_api_key=True,
        api_key_placeholder="sk-...",
        api_key_url="https://platform.deepseek.com/api_keys",
        default_base_url="https://api.deepseek.com",
        base_url_configurable=True,
        supports_live_catalog=True,
        live_catalog_requires_key=True,
        free_tier_note="Pay-as-you-go; off-peak hours are discounted. Use 'Browse live catalog' to list every DeepSeek model your key and endpoint can use.",
        models=[
            # Official DeepSeek API (https://api-docs.deepseek.com/quick_start/pricing). Prices change often: check the live page.
            ModelSpec("deepseek-v4-flash", "DeepSeek V4 Flash", 1048576, 0.14, 0.28, TIER_BUDGET,
                      ["json_mode", "tools", "reasoning", "long_context", "fast"], True,
                      "Recommended: fast, low-cost V4 model for agent JSON output (official API)."),
            ModelSpec("deepseek-v4-pro", "DeepSeek V4 Pro", 1048576, 0.435, 0.87, TIER_BUDGET,
                      ["json_mode", "tools", "reasoning", "long_context"], True,
                      "Strongest DeepSeek reasoning for deep investigations (official API)."),
            ModelSpec("deepseek-v4-flash-vision-exp", "DeepSeek V4 Flash Vision (experimental)", 1048576, 0.14, 0.28, TIER_BUDGET,
                      ["json_mode", "tools", "vision", "long_context"], False,
                      "Experimental multimodal V4 Flash (official API)."),
            ModelSpec("deepseek-chat", "DeepSeek Chat (alias)", 131072, 0.14, 0.28, TIER_BUDGET,
                      ["json_mode", "tools"], False,
                      "Legacy alias kept for older keys; prefer deepseek-v4-flash."),
            ModelSpec("deepseek-reasoner", "DeepSeek Reasoner (alias)", 131072, 0.14, 0.28, TIER_BUDGET,
                      ["reasoning"], False,
                      "Legacy thinking-mode alias; no JSON mode, so agents fall back to extracting JSON."),
            # Hosted naming used by OpenAI-compatible inference hosts (set the host's endpoint URL).
            ModelSpec("deepseek-ai/deepseek-v4.1-flash-1214", "DeepSeek V4.1 Flash (hosted, 2026-12-14)", 1048576, 0.05, 0.48, TIER_BUDGET,
                      ["json_mode", "tools", "reasoning", "long_context"], False,
                      "For OpenAI-compatible hosts that use Hugging Face style IDs (set the host's endpoint URL). Price shown is the OpenRouter rate; your host's may differ."),
        ],
    ),
    ProviderSpec(
        id="ollama",
        name="Ollama (Self-Hosted)",
        description="Run open-weights models on your own hardware. No data leaves your network.",
        litellm_prefix="ollama_chat",
        requires_api_key=False,
        default_base_url="http://host.docker.internal:11434",
        base_url_configurable=True,
        supports_live_catalog=True,
        live_catalog_requires_key=False,
        free_tier_note="Free: runs on your own CPU or GPU.",
        models=[
            ModelSpec("qwen3:8b", "Qwen3 8B", 40960, 0, 0, TIER_FREE,
                      ["json_mode", "tools", "reasoning"], True, "Good local reasoning at 8B. Needs ~6 GB VRAM."),
            ModelSpec("llama3.1:8b", "Llama 3.1 8B", 131072, 0, 0, TIER_FREE,
                      ["json_mode", "tools"], False, "Widely available local baseline."),
            ModelSpec("gemma3:12b", "Gemma 3 12B", 131072, 0, 0, TIER_FREE,
                      ["json_mode", "vision"], False, "Local multimodal model. Needs ~9 GB VRAM."),
            ModelSpec("gpt-oss:20b", "GPT-OSS 20B", 131072, 0, 0, TIER_FREE,
                      ["json_mode", "tools", "reasoning"], False, "OpenAI open-weights. Needs ~16 GB VRAM."),
        ],
    ),
]

_PROVIDER_INDEX: Dict[str, ProviderSpec] = {p.id: p for p in PROVIDERS}


def get_provider(provider_id: str) -> Optional[ProviderSpec]:
    return _PROVIDER_INDEX.get(provider_id)


def get_model(provider_id: str, model_id: str) -> Optional[ModelSpec]:
    provider = get_provider(provider_id)
    if not provider:
        return None
    return next((m for m in provider.models if m.id == model_id), None)


def model_supports(provider_id: str, model_id: str, capability: str) -> Optional[bool]:
    """True/False when the model is catalogued, None when unknown (custom / live model)."""
    model = get_model(provider_id, model_id)
    if model is None:
        return None
    return capability in model.capabilities


def litellm_model_name(provider_id: str, model_id: str) -> str:
    provider = get_provider(provider_id)
    if not provider or not provider.litellm_prefix:
        return model_id
    return f"{provider.litellm_prefix}/{model_id}"


def tier_for_cost(input_cost_per_m: float) -> str:
    return _tier_for(input_cost_per_m)
