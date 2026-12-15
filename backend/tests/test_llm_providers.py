import json
from types import SimpleNamespace

import pytest

from app.ai.llm_client import LLMClient
from app.llm import runtime as runtime_mod
from app.llm.catalog import PROVIDERS, get_provider, litellm_model_name, model_supports
from app.llm.crypto import decrypt_secret, encrypt_secret, mask_secret
from app.llm.runtime import LLMCallError, LLMRuntimeConfig, _classify, complete
from app.llm.service import LLMConfigService


@pytest.fixture(autouse=True)
def _reset_breaker():
    runtime_mod.reset_circuit_breaker()
    yield
    runtime_mod.reset_circuit_breaker()


# ----------------------------------------------------------------- catalog
def test_catalog_has_required_providers_and_valid_models():
    ids = {p.id for p in PROVIDERS}
    assert {"mock", "openrouter", "groq", "openai", "nvidia_nim", "deepseek", "ollama"} <= ids
    for provider in PROVIDERS:
        assert provider.models, f"{provider.id} has no models"
        assert any(m.recommended for m in provider.models), f"{provider.id} has no recommended model"
        seen = set()
        for m in provider.models:
            assert m.id not in seen, f"duplicate model {m.id}"
            seen.add(m.id)
            assert m.tier in {"free", "budget", "standard", "premium"}
            assert m.input_cost_per_m >= 0 and m.output_cost_per_m >= 0
            if m.tier == "free":
                assert m.input_cost_per_m == 0


def test_openrouter_catalog_lists_free_models():
    free = [m for m in get_provider("openrouter").models if m.id.endswith(":free")]
    assert len(free) >= 4
    assert all(m.input_cost_per_m == 0 for m in free)


def test_litellm_model_name_prefixes():
    assert litellm_model_name("groq", "openai/gpt-oss-20b") == "groq/openai/gpt-oss-20b"
    assert litellm_model_name("openrouter", "google/gemma-4-31b-it:free") == "openrouter/google/gemma-4-31b-it:free"
    assert litellm_model_name("nvidia_nim", "nvidia/x") == "nvidia_nim/nvidia/x"
    assert litellm_model_name("openai", "gpt-6-luna") == "openai/gpt-6-luna"
    assert model_supports("openrouter", "nvidia/nemotron-3-ultra-550b-a55b:free", "json_mode") is False
    assert model_supports("openrouter", "unknown/custom-model", "json_mode") is None


# ------------------------------------------------------------------ crypto
def test_encrypt_roundtrip_and_ciphertext_hides_key():
    key = "sk-or-v1-abcdef1234567890abcdef1234567890"
    token = encrypt_secret(key)
    assert key not in token
    assert decrypt_secret(token) == key
    assert decrypt_secret("not-a-valid-token") is None
    assert decrypt_secret(None) is None


@pytest.mark.parametrize(
    "raw,expected_prefix",
    [
        ("sk-or-v1-abcdef1234567890wxyz", "sk-or-"),
        ("gsk_ABCDEFGHIJKLMNOPwxyz", "gsk_"),
        ("nvapi-ABCDEFGHIJKLMNOPwxyz", "nvapi-"),
        ("sk-proj-ABCDEFGHIJKLMNOPwxyz", "sk-proj-"),
    ],
)
def test_mask_secret_shows_only_prefix_and_last4(raw, expected_prefix):
    masked = mask_secret(raw)
    assert masked.startswith(expected_prefix)
    assert masked.endswith("wxyz")
    assert "••••" in masked
    assert raw[len(expected_prefix):-4] not in masked
    assert mask_secret("short") == "••••••••"
    assert mask_secret(None) is None


# ------------------------------------------------------------- llm client
def test_extract_json_handles_fences_and_reasoning():
    assert json.loads(LLMClient.extract_json('{"a": 1}')) == {"a": 1}
    fenced = 'Here you go:\n```json\n{"severity": "HIGH"}\n```'
    assert json.loads(LLMClient.extract_json(fenced)) == {"severity": "HIGH"}
    reasoning = '<think>let me consider {not json}</think>\nResult: {"ok": true} done'
    assert json.loads(LLMClient.extract_json(reasoning)) == {"ok": True}
    assert LLMClient.extract_json("no json here") is None
    assert LLMClient.extract_json("") is None


async def test_generate_response_offline_uses_heuristic(monkeypatch):
    async def fake_resolve(force_refresh=False):
        return runtime_mod.OFFLINE_RUNTIME

    monkeypatch.setattr(runtime_mod, "resolve_runtime_config", fake_resolve)
    out = await LLMClient.generate_response("You are the Triage Agent", "ssh brute force triage")
    data = json.loads(out)
    assert data["mitre_technique_id"] == "T1110.001"


async def test_generate_response_falls_back_when_provider_fails(monkeypatch):
    online = LLMRuntimeConfig(provider="groq", model="openai/gpt-oss-20b", api_key="gsk_test", source="database")

    async def fake_resolve(force_refresh=False):
        return online

    async def failing_complete(*args, **kwargs):
        raise LLMCallError("Authentication failed", "AUTHENTICATION")

    monkeypatch.setattr(runtime_mod, "resolve_runtime_config", fake_resolve)
    monkeypatch.setattr(runtime_mod, "complete", failing_complete)
    out = await LLMClient.generate_response("You are the Triage Agent", "sql injection triage")
    assert json.loads(out)["attack_category"] == "INITIAL_ACCESS"


async def test_generate_response_uses_provider_json(monkeypatch):
    online = LLMRuntimeConfig(provider="openrouter", model="google/gemma-4-31b-it:free", api_key="sk-or-x", source="database")

    async def fake_resolve(force_refresh=False):
        return online

    async def ok_complete(*args, **kwargs):
        assert kwargs["json_mode"] is True
        return '```json\n{"severity": "LOW", "escalate_to_incident": false}\n```', {}

    monkeypatch.setattr(runtime_mod, "resolve_runtime_config", fake_resolve)
    monkeypatch.setattr(runtime_mod, "complete", ok_complete)
    out = await LLMClient.generate_response("Triage", "anything")
    assert json.loads(out) == {"severity": "LOW", "escalate_to_incident": False}


# ---------------------------------------------------------------- runtime
def test_env_fallback_requires_key(monkeypatch):
    monkeypatch.setattr(runtime_mod.settings, "AI_PROVIDER", "groq")
    monkeypatch.setattr(runtime_mod.settings, "GROQ_API_KEY", None)
    assert runtime_mod._runtime_from_env().provider == "mock"
    monkeypatch.setattr(runtime_mod.settings, "GROQ_API_KEY", "gsk_envkey123456")
    monkeypatch.setattr(runtime_mod.settings, "AI_MODEL", "openai/gpt-oss-120b")
    cfg = runtime_mod._runtime_from_env()
    assert (cfg.provider, cfg.model, cfg.source) == ("groq", "openai/gpt-oss-120b", "environment")
    assert cfg.litellm_model == "groq/openai/gpt-oss-120b"


def test_error_classification_never_leaks_key():
    secret = "sk-or-v1-supersecretvalue1234567890"

    class AuthenticationError(Exception):
        pass

    err = _classify(AuthenticationError(f"401 invalid api key {secret}"), secret)
    assert err.kind == "AUTHENTICATION"
    assert secret not in str(err)

    class RateLimitError(Exception):
        pass

    assert _classify(RateLimitError("429 too many"), None).kind == "RATE_LIMITED"

    class NotFoundError(Exception):
        pass

    assert _classify(NotFoundError("model x does not exist"), None).kind == "MODEL_NOT_FOUND"


async def test_complete_retries_without_response_format(monkeypatch):
    calls = []

    async def fake_acompletion(**kwargs):
        calls.append(kwargs)
        if "response_format" in kwargs:
            raise Exception("BadRequest: response_format json_object is not supported for this model")
        msg = SimpleNamespace(content='{"ok": 1}', reasoning_content=None)
        return SimpleNamespace(choices=[SimpleNamespace(message=msg)], usage=None)

    monkeypatch.setattr(runtime_mod.litellm, "acompletion", fake_acompletion)
    cfg = LLMRuntimeConfig(provider="openrouter", model="some/custom-model", api_key="sk-or-k")
    content, _ = await complete(cfg, [{"role": "user", "content": "hi"}], json_mode=True)
    assert content == '{"ok": 1}'
    assert len(calls) == 2
    assert calls[0]["model"] == "openrouter/some/custom-model"
    assert calls[0]["api_key"] == "sk-or-k"


async def test_connection_probe_reports_failure(monkeypatch):
    async def fake_acompletion(**kwargs):
        class AuthenticationError(Exception):
            pass
        raise AuthenticationError("Incorrect API key provided: gsk_bad...")

    monkeypatch.setattr(runtime_mod.litellm, "acompletion", fake_acompletion)
    cfg = LLMRuntimeConfig(provider="groq", model="openai/gpt-oss-20b", api_key="gsk_bad")
    result = await LLMConfigService.test_connection(cfg)
    assert result["success"] is False
    assert result["error_kind"] == "AUTHENTICATION"


async def test_connection_probe_offline_succeeds():
    result = await LLMConfigService.test_connection(runtime_mod.OFFLINE_RUNTIME)
    assert result["success"] is True


# ---------------------------------------------------------- live catalogs
def test_parse_openrouter_live_catalog():
    payload = {"data": [
        {"id": "google/gemma-4-31b-it:free", "name": "Gemma", "context_length": 262144,
         "pricing": {"prompt": "0", "completion": "0"}, "supported_parameters": ["tools", "response_format"],
         "architecture": {"input_modalities": ["text"], "output_modalities": ["text"]}},
        {"id": "x/paid", "name": "Paid", "context_length": 8000,
         "pricing": {"prompt": "0.000001", "completion": "0.000002"}, "supported_parameters": [],
         "architecture": {"input_modalities": ["text", "image"], "output_modalities": ["text"]}},
        {"id": "openrouter/auto", "pricing": {"prompt": "-1", "completion": "-1"}, "architecture": {}},
        {"id": "img/gen", "pricing": {"prompt": "0", "completion": "0"}, "architecture": {"output_modalities": ["image"]}},
        {"id": "google/lyria-music", "pricing": {"prompt": "0", "completion": "0"},
         "architecture": {"output_modalities": ["text", "audio"]}},
    ]}
    models = LLMConfigService._parse_live_models(get_provider("openrouter"), payload)
    ids = [m.id for m in models]
    assert ids[0] == "google/gemma-4-31b-it:free"  # curated + recommended sorts first
    assert "openrouter/auto" not in ids and "img/gen" not in ids and "google/lyria-music" not in ids
    paid = next(m for m in models if m.id == "x/paid")
    assert paid.input_cost_per_m == 1.0 and paid.output_cost_per_m == 2.0
    assert paid.tier == "standard" and "vision" in paid.capabilities


def test_parse_groq_live_catalog_filters_non_chat():
    payload = {"data": [
        {"id": "openai/gpt-oss-20b", "context_window": 131072, "active": True},
        {"id": "whisper-large-v3", "active": True},
        {"id": "retired-model", "active": False},
    ]}
    models = LLMConfigService._parse_live_models(get_provider("groq"), payload)
    assert [m.id for m in models] == ["openai/gpt-oss-20b"]
    assert models[0].input_cost_per_m == 0.075  # merged from curated catalog


async def test_circuit_breaker_skips_dead_provider(monkeypatch):
    online = LLMRuntimeConfig(provider="ollama", model="qwen3:8b", base_url="http://dead:11434", source="database")
    calls = {"n": 0}

    async def fake_resolve(force_refresh=False):
        return online

    async def unreachable(*args, **kwargs):
        calls["n"] += 1
        raise LLMCallError("Could not reach the provider endpoint.", "CONNECTION")

    monkeypatch.setattr(runtime_mod, "resolve_runtime_config", fake_resolve)
    monkeypatch.setattr(runtime_mod, "complete", unreachable)
    for _ in range(3):  # triage, investigation, response
        out = await LLMClient.generate_response("You are the Triage Agent", "ssh triage")
        assert json.loads(out)["severity"]
    assert calls["n"] == 1  # breaker opened after the first hard failure
    runtime_mod.invalidate_runtime_cache()  # saving a new config resets the breaker
    await LLMClient.generate_response("You are the Triage Agent", "ssh triage")
    assert calls["n"] == 2


async def test_rate_limit_does_not_trip_breaker(monkeypatch):
    online = LLMRuntimeConfig(provider="groq", model="openai/gpt-oss-20b", api_key="gsk_x", source="database")
    calls = {"n": 0}

    async def fake_resolve(force_refresh=False):
        return online

    async def limited(*args, **kwargs):
        calls["n"] += 1
        raise LLMCallError("Rate limited", "RATE_LIMITED")

    monkeypatch.setattr(runtime_mod, "resolve_runtime_config", fake_resolve)
    monkeypatch.setattr(runtime_mod, "complete", limited)
    await LLMClient.generate_response("Triage", "x")
    await LLMClient.generate_response("Triage", "x")
    assert calls["n"] == 2


async def test_provider_lookup_survives_a_stale_pool_instead_of_going_offline(monkeypatch):
    """Celery runs each task in a new event loop. A pooled connection from the previous loop used
    to make the lookup fail, and training silently fell back to the offline engine."""
    active = LLMRuntimeConfig(provider="openrouter", model="google/gemma-4-31b-it:free", api_key="k", source="database")

    async def stale_pool(_factory):
        raise RuntimeError("attached to a different loop")

    async def fresh():
        return active

    monkeypatch.setattr(runtime_mod, "_db_config", stale_pool)
    monkeypatch.setattr(runtime_mod, "_db_config_fresh", fresh)
    runtime_mod.invalidate_runtime_cache()
    try:
        assert await runtime_mod.resolve_runtime_config(force_refresh=True) == active
    finally:
        runtime_mod.invalidate_runtime_cache()


def test_worker_tasks_reset_the_shared_pool_around_each_event_loop(monkeypatch):
    from app.workers import tasks

    calls = []

    async def forget():
        calls.append("reset")

    async def body():
        calls.append("task")
        return 7

    monkeypatch.setattr(tasks, "_forget_shared_pool", forget)
    assert tasks._run_loop(body) == 7
    assert calls == ["reset", "task", "reset"]


# ----------------------------------------------------------------- DeepSeek
def test_deepseek_provider_routes_to_the_configured_endpoint(monkeypatch):
    spec = get_provider("deepseek")
    assert spec and spec.base_url_configurable and spec.default_base_url == "https://api.deepseek.com"
    assert {"deepseek-v4-flash", "deepseek-v4-pro"} <= {m.id for m in spec.models}
    assert litellm_model_name("deepseek", "deepseek-v4-flash") == "deepseek/deepseek-v4-flash"
    # an OpenAI-compatible host with Hugging Face style IDs keeps the full ID after the prefix
    hosted = LLMRuntimeConfig(provider="deepseek", model="deepseek-ai/deepseek-v4.1-flash-1214",
                              api_key="sk-test-1234567890", base_url="https://host.example/api/v1/")
    kwargs = runtime_mod._completion_kwargs(hosted, [{"role": "user", "content": "hi"}], 0.2, 64, 10, 0)
    assert kwargs["model"] == "deepseek/deepseek-ai/deepseek-v4.1-flash-1214"
    assert kwargs["api_base"] == "https://host.example/api/v1"
    assert kwargs["api_key"] == "sk-test-1234567890"

    monkeypatch.setattr(runtime_mod.settings, "AI_PROVIDER", "deepseek")
    monkeypatch.setattr(runtime_mod.settings, "AI_MODEL", "deepseek-v4-flash")
    monkeypatch.setattr(runtime_mod.settings, "DEEPSEEK_API_KEY", "sk-env-1234567890")
    monkeypatch.setattr(runtime_mod.settings, "DEEPSEEK_BASE_URL", "https://host.example/api/v1")
    cfg = runtime_mod._runtime_from_env()
    assert (cfg.provider, cfg.base_url, cfg.source) == ("deepseek", "https://host.example/api/v1", "environment")


def test_deepseek_live_catalog_keeps_only_deepseek_chat_models():
    payload = {"data": [
        {"id": "deepseek-ai/deepseek-v4.1-flash-1214", "owned_by": "deepseek-ai"},
        {"id": "deepseek-v4-pro", "owned_by": "deepseek"},
        {"id": "deepseek-ai/deepseek-embed-v2", "owned_by": "deepseek-ai"},
        {"id": "qwen/qwen3.7-plus", "owned_by": "qwen"},
    ]}
    models = LLMConfigService._parse_live_models(get_provider("deepseek"), payload)
    ids = [m.id for m in models]
    assert set(ids) == {"deepseek-ai/deepseek-v4.1-flash-1214", "deepseek-v4-pro"}
    pro = next(m for m in models if m.id == "deepseek-v4-pro")
    assert pro.input_cost_per_m == 0.435 and "json_mode" in pro.capabilities  # merged from the curated catalog
