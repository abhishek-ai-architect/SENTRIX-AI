"""
Runtime resolution of the active LLM provider and a single LiteLLM completion path.

Resolution order (first match wins):
  1. Database: the `llm_provider_configs` row with is_active=True (set via Settings > AI Models).
  2. Environment: AI_PROVIDER / AI_MODEL plus the matching *_API_KEY variable.
  3. Offline heuristic engine ("mock").
"""
import asyncio
from dataclasses import dataclass
import logging
import re
import time
from typing import AsyncIterator, Any, Dict, List, Optional, Tuple, Union

import httpx

from app.core.config import settings
from app.llm.catalog import MOCK_MODEL_ID, get_provider, litellm_model_name, model_supports
from app.llm.crypto import decrypt_secret, mask_secret

logger = logging.getLogger(__name__)

_ENV_KEY_MAP = {
    "openrouter": "OPENROUTER_API_KEY",
    "groq": "GROQ_API_KEY",
    "openai": "OPENAI_API_KEY",
    "nvidia_nim": "NVIDIA_NIM_API_KEY",
    "deepseek": "DEEPSEEK_API_KEY",
}

_CACHE_TTL_SECONDS = 15.0
_cache: Dict[str, Any] = {"config": None, "expires": 0.0}

try:  # Configure LiteLLM once: silently drop params a model does not support (e.g. temperature on reasoning models).
    import litellm

    litellm.drop_params = True
    litellm.suppress_debug_info = True
except Exception:  # pragma: no cover - litellm is a hard dependency, guard keeps tests importable
    litellm = None  # type: ignore


@dataclass(frozen=True)
class LLMRuntimeConfig:
    provider: str
    model: str
    api_key: Optional[str] = None
    base_url: Optional[str] = None
    source: str = "default"  # database | environment | default

    @property
    def is_offline(self) -> bool:
        return self.provider == "mock"

    @property
    def litellm_model(self) -> str:
        return litellm_model_name(self.provider, self.model)

    @property
    def label(self) -> str:
        """Model label persisted on agent runs and chat messages."""
        return self.model if self.is_offline else f"{self.provider}/{self.model}"


OFFLINE_RUNTIME = LLMRuntimeConfig(provider="mock", model=MOCK_MODEL_ID, source="default")


def invalidate_runtime_cache() -> None:
    _cache["config"] = None
    _cache["expires"] = 0.0
    reset_circuit_breaker()


# ---------------------------------------------------------------------------
# Circuit breaker: after a hard failure (provider unreachable, key rejected, model
# missing, timeout) skip the provider for a cooldown so multi-agent workflows fall
# back to the heuristic engine immediately instead of waiting on every call.
# ---------------------------------------------------------------------------
BREAKER_COOLDOWN_SECONDS = 60.0
_BREAKER_TRIP_KINDS = {"CONNECTION", "AUTHENTICATION", "TIMEOUT", "MODEL_NOT_FOUND"}
_breaker: Dict[str, float] = {}
_breaker_kind: Dict[str, str] = {}


def breaker_open(runtime: "LLMRuntimeConfig") -> bool:
    until = _breaker.get(runtime.label)
    if until is None:
        return False
    if time.monotonic() >= until:
        _breaker.pop(runtime.label, None)
        return False
    return True


def breaker_status(runtime: "LLMRuntimeConfig") -> Optional[Tuple[str, float]]:
    """(failure kind, seconds until the provider is tried again) while the breaker is open."""
    if not breaker_open(runtime):
        return None
    return _breaker_kind.get(runtime.label, "PROVIDER_ERROR"), round(_breaker[runtime.label] - time.monotonic(), 1)


def record_failure(runtime: "LLMRuntimeConfig", kind: str) -> None:
    if kind in _BREAKER_TRIP_KINDS:
        _breaker[runtime.label] = time.monotonic() + BREAKER_COOLDOWN_SECONDS
        _breaker_kind[runtime.label] = kind


def reset_circuit_breaker() -> None:
    _breaker.clear()
    _breaker_kind.clear()


def _runtime_from_env() -> LLMRuntimeConfig:
    provider_id = (settings.AI_PROVIDER or "mock").strip().lower()
    provider = get_provider(provider_id)
    if not provider or provider_id == "mock":
        return OFFLINE_RUNTIME

    api_key = None
    if provider.requires_api_key:
        api_key = getattr(settings, _ENV_KEY_MAP.get(provider_id, ""), None) or None
        if not api_key:
            return OFFLINE_RUNTIME

    base_url = settings.OLLAMA_BASE_URL if provider_id == "ollama" else settings.DEEPSEEK_BASE_URL if provider_id == "deepseek" else None
    return LLMRuntimeConfig(
        provider=provider_id,
        model=settings.AI_MODEL,
        api_key=api_key,
        base_url=base_url,
        source="environment",
    )


async def _db_config(session_factory) -> Optional[LLMRuntimeConfig]:
    """The administrator's active provider from Settings > AI Models, or None."""
    from sqlalchemy import select
    from app.models.llm_config import LLMProviderConfig

    async with session_factory() as session:
        row = (
            await session.execute(
                select(LLMProviderConfig).where(LLMProviderConfig.is_active.is_(True)).limit(1)
            )
        ).scalar_one_or_none()
    if row is None or not get_provider(row.provider):
        return None
    api_key = decrypt_secret(row.api_key_encrypted)
    provider = get_provider(row.provider)
    if provider.requires_api_key and not api_key:
        logger.warning(
            "Active LLM provider '%s' has an unreadable API key (encryption secret changed?). "
            "Falling back to environment configuration.", row.provider
        )
        return None
    return LLMRuntimeConfig(provider=row.provider, model=row.model, api_key=api_key,
                            base_url=row.base_url, source="database")


async def _db_config_fresh() -> Optional[LLMRuntimeConfig]:
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    try:
        return await _db_config(async_sessionmaker(bind=engine, expire_on_commit=False))
    finally:
        await engine.dispose()


async def resolve_runtime_config(force_refresh: bool = False) -> LLMRuntimeConfig:
    """Return the active runtime config (cached for a few seconds per process)."""
    now = time.monotonic()
    if not force_refresh and _cache["config"] is not None and now < _cache["expires"]:
        return _cache["config"]

    config: Optional[LLMRuntimeConfig] = None
    try:
        from app.core.database import AsyncSessionLocal

        config = await _db_config(AsyncSessionLocal)
    except Exception as exc:
        # The shared pool can hold a connection from another event loop (Celery runs each task in
        # a new loop). Retry once on a throwaway connection instead of silently going offline.
        logger.warning("LLM provider lookup failed on the shared pool (%s); retrying on a fresh connection",
                       exc.__class__.__name__)
        try:
            config = await _db_config_fresh()
        except Exception as exc2:  # DB unavailable (unit tests, migrations pending) -> env fallback
            logger.warning("LLM provider lookup unavailable (%s); using environment configuration",
                           exc2.__class__.__name__)

    if config is None:
        config = _runtime_from_env()

    _cache["config"] = config
    _cache["expires"] = now + _CACHE_TTL_SECONDS
    return config


# ---------------------------------------------------------------------------
# Completion
# ---------------------------------------------------------------------------

class LLMCallError(Exception):
    """Normalised, secret-free provider error."""

    def __init__(self, message: str, kind: str = "PROVIDER_ERROR"):
        super().__init__(message)
        self.kind = kind


def _sanitize(message: str, secret: Optional[str]) -> str:
    text = str(message or "")
    if secret:
        text = text.replace(secret, mask_secret(secret) or "***")
    # Defensive: scrub anything that looks like a bearer token / provider key.
    text = re.sub(r"(sk-[A-Za-z0-9\-_]{6})[A-Za-z0-9\-_]{10,}", r"\1••••", text)
    text = re.sub(r"((?:gsk|nvapi)[_-][A-Za-z0-9]{4})[A-Za-z0-9\-_]{10,}", r"\1••••", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:500]


def _classify(exc: Exception, secret: Optional[str]) -> LLMCallError:
    name = type(exc).__name__
    raw = _sanitize(str(exc), secret)
    if isinstance(exc, asyncio.TimeoutError) or "Timeout" in name:
        return LLMCallError("The provider did not respond before the timeout. Try again or pick a faster model.", "TIMEOUT")
    if "Authentication" in name or "PermissionDenied" in name or " 401" in raw or "invalid api key" in raw.lower():
        return LLMCallError(f"Authentication failed: the API key was rejected by the provider. ({raw[:160]})", "AUTHENTICATION")
    if "NotFound" in name or " 404" in raw:
        return LLMCallError(f"Model not found or not enabled for this key. ({raw[:200]})", "MODEL_NOT_FOUND")
    if "RateLimit" in name or " 429" in raw:
        return LLMCallError(f"Rate limit or quota exceeded at the provider. ({raw[:200]})", "RATE_LIMITED")
    if "APIConnection" in name or "ConnectError" in raw or "Connection refused" in raw:
        return LLMCallError(f"Could not reach the provider endpoint. ({raw[:200]})", "CONNECTION")
    if "BadRequest" in name or "UnsupportedParams" in name:
        return LLMCallError(f"The provider rejected the request. ({raw[:240]})", "BAD_REQUEST")
    return LLMCallError(f"Provider error: {raw[:300]}", "PROVIDER_ERROR")


def _is_response_format_rejection(exc: Exception) -> bool:
    text = str(exc).lower()
    return any(tok in text for tok in ("response_format", "json_object", "json mode", "json_schema", "structured output"))


def _completion_kwargs(
    runtime: LLMRuntimeConfig,
    messages: List[Dict[str, str]],
    temperature: float,
    max_tokens: Optional[int],
    timeout: Optional[float],
    num_retries: int,
) -> Dict[str, Any]:
    kwargs: Dict[str, Any] = {
        "model": runtime.litellm_model,
        "messages": messages,
        "temperature": temperature,
        # Separate connect timeout: an unreachable/blackholed endpoint fails in seconds,
        # while long generations still get the full read budget.
        "timeout": httpx.Timeout(
            float(timeout or settings.LLM_REQUEST_TIMEOUT_SECONDS),
            connect=float(settings.LLM_CONNECT_TIMEOUT_SECONDS),
        ),
        "num_retries": num_retries,
    }
    if max_tokens:
        kwargs["max_tokens"] = max_tokens
    if runtime.api_key:
        kwargs["api_key"] = runtime.api_key
    if runtime.base_url:
        kwargs["api_base"] = runtime.base_url.rstrip("/")
    if runtime.provider == "openrouter":
        kwargs["extra_headers"] = {"HTTP-Referer": "https://sentrix.local", "X-Title": "SENTRIX AI SOC"}
    return kwargs


async def complete(
    runtime: LLMRuntimeConfig,
    messages: List[Dict[str, str]],
    *,
    temperature: float = 0.2,
    max_tokens: Optional[int] = None,
    json_mode: bool = False,
    timeout: Optional[float] = None,
    num_retries: int = 1,
) -> Tuple[str, Dict[str, Any]]:
    """Execute one chat completion through LiteLLM. Returns (content, usage). Raises LLMCallError."""
    if litellm is None:  # pragma: no cover
        raise LLMCallError("LiteLLM is not installed in this environment.", "CONFIGURATION")
    if runtime.is_offline:
        raise LLMCallError("Offline heuristic engine does not use LiteLLM.", "CONFIGURATION")

    kwargs = _completion_kwargs(runtime, messages, temperature, max_tokens, timeout, num_retries)

    # Only request JSON mode when the model is known (or assumed) to support it.
    use_json = json_mode and model_supports(runtime.provider, runtime.model, "json_mode") is not False
    if use_json:
        kwargs["response_format"] = {"type": "json_object"}

    try:
        response = await litellm.acompletion(**kwargs)
    except Exception as exc:
        if use_json and _is_response_format_rejection(exc):
            kwargs.pop("response_format", None)
            try:
                response = await litellm.acompletion(**kwargs)
            except Exception as retry_exc:
                raise _classify(retry_exc, runtime.api_key) from None
        else:
            raise _classify(exc, runtime.api_key) from None

    try:
        message = response.choices[0].message
        content = message.content or ""
    except Exception:
        raise LLMCallError("Provider returned an empty or malformed response.", "EMPTY_RESPONSE") from None

    usage: Dict[str, Any] = {}
    try:
        u = getattr(response, "usage", None)
        if u is not None:
            usage = {
                "prompt_tokens": getattr(u, "prompt_tokens", None),
                "completion_tokens": getattr(u, "completion_tokens", None),
                "total_tokens": getattr(u, "total_tokens", None),
            }
        if not content and getattr(message, "reasoning_content", None):
            usage["reasoning_only"] = True
    except Exception:
        pass
    return content, usage


class ReasoningProgress:
    """Yielded by ``stream_complete(report_reasoning=True)`` while a reasoning model is thinking."""

    __slots__ = ("chars",)

    def __init__(self, chars: int):
        self.chars = chars

    def __repr__(self) -> str:  # pragma: no cover
        return f"ReasoningProgress({self.chars})"


REASONING_REPORT_EVERY = 400  # chars of reasoning between progress reports


async def stream_complete(
    runtime: LLMRuntimeConfig,
    messages: List[Dict[str, str]],
    *,
    temperature: float = 0.2,
    max_tokens: Optional[int] = None,
    timeout: Optional[float] = None,
    report_reasoning: bool = False,
    reasoning_effort: Optional[str] = None,
) -> AsyncIterator[Union[str, ReasoningProgress]]:
    """Stream a chat completion as text deltas. Reasoning (``reasoning_content`` or inline
    <think>...</think> blocks) never reaches the answer; with ``report_reasoning`` its progress is
    reported as ``ReasoningProgress`` items so a UI can show that the model is thinking.

    Raises LLMCallError if the call fails, or if the token budget ran out before any answer text
    (a reasoning model that spent everything thinking); callers fall back to a non-LLM answer.

    ``reasoning_effort`` ("low" | "medium" | "high") is forwarded where it is safe for every model
    of the provider: OpenRouter normalises ``reasoning.effort`` and ignores it for models that do
    not reason. Other providers keep their defaults.
    """
    if litellm is None:  # pragma: no cover
        raise LLMCallError("LiteLLM is not installed in this environment.", "CONFIGURATION")
    if runtime.is_offline:
        raise LLMCallError("Offline heuristic engine does not use LiteLLM.", "CONFIGURATION")
    kwargs = _completion_kwargs(runtime, messages, temperature, max_tokens, timeout, 0)
    kwargs["stream"] = True
    if reasoning_effort and runtime.provider == "openrouter":
        kwargs["extra_body"] = {"reasoning": {"effort": reasoning_effort}}
    try:
        stream = await litellm.acompletion(**kwargs)
    except Exception as exc:
        raise _classify(exc, runtime.api_key) from None

    in_think = False
    buffer = ""
    reasoning_chars = 0
    reported = 0
    produced = False
    finish: Optional[str] = None
    try:
        async for part in stream:
            try:
                choice = part.choices[0]
                delta = choice.delta.content or ""
                thought = getattr(choice.delta, "reasoning_content", None) or ""
                finish = getattr(choice, "finish_reason", None) or finish
            except Exception:
                delta, thought = "", ""
            if thought:
                reasoning_chars += len(thought)
            if report_reasoning and reasoning_chars - reported >= REASONING_REPORT_EVERY and not produced:
                reported = reasoning_chars
                yield ReasoningProgress(reasoning_chars)
            if not delta:
                continue
            if in_think:
                reasoning_chars += len(delta)
            buffer += delta
            out = ""
            while buffer:
                if in_think:
                    end = buffer.find("</think>")
                    if end == -1:
                        buffer = buffer[-8:]  # keep a tail in case the tag is split
                        break
                    buffer = buffer[end + len("</think>"):]
                    in_think = False
                else:
                    start = buffer.find("<think>")
                    if start == -1:
                        # hold back a possible partial "<think>" split across deltas
                        lt = buffer.rfind("<")
                        tail = buffer[lt:] if lt != -1 else ""
                        safe = lt if tail and len(tail) < 7 and "<think>".startswith(tail) else len(buffer)
                        out += buffer[:safe]
                        buffer = buffer[safe:]
                        break
                    out += buffer[:start]
                    buffer = buffer[start + len("<think>"):]
                    in_think = True
            if out:
                produced = produced or bool(out.strip())
                yield out
        if buffer and not in_think:
            produced = produced or bool(buffer.strip())
            yield buffer
        if not produced:
            if finish == "length":
                raise LLMCallError(
                    "The model used its whole token budget on reasoning before answering.", "EMPTY_RESPONSE"
                )
            raise LLMCallError("The model returned no answer text.", "EMPTY_RESPONSE")
    except LLMCallError:
        raise
    except Exception as exc:
        raise _classify(exc, runtime.api_key) from None
