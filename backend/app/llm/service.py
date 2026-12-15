from datetime import datetime, timezone
import logging
import time
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse
import uuid

import httpx
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.exceptions import NotFoundException, ValidationException
from app.llm.catalog import (
    MOCK_MODEL_ID,
    PROVIDERS,
    ProviderSpec,
    get_model,
    get_provider,
    tier_for_cost,
)
from app.llm.crypto import decrypt_secret, encrypt_secret, mask_secret
from app.llm.runtime import (
    _ENV_KEY_MAP,
    LLMCallError,
    LLMRuntimeConfig,
    complete,
    invalidate_runtime_cache,
    resolve_runtime_config,
)
from app.llm.schemas import (
    LLMActiveRuntime,
    LLMLiveModelsResponse,
    LLMModelInfo,
    LLMProviderInfo,
    LLMProvidersResponse,
    LLMProviderState,
    LLMSaveTestResponse,
)
from app.models.audit import AuditLog
from app.models.llm_config import LLMProviderConfig
from app.models.user import User

logger = logging.getLogger(__name__)

TEST_SYSTEM_PROMPT = "You are a connectivity probe for a security operations platform. Reply with the single word: OPERATIONAL"
TEST_USER_PROMPT = "Connection test. Reply with exactly one word."

_LIVE_EXCLUDE = {
    "groq": ("whisper", "tts", "guard", "playai", "orpheus", "distil"),
    "openai": ("audio", "realtime", "transcribe", "tts", "image", "search", "embedding", "moderation", "dall-e", "whisper", "davinci", "babbage", "sora"),
    "deepseek": ("embed", "rerank", "whisper", "tts", "image", "audio", "moderation", "guard"),
    "nvidia_nim": ("embed", "safety", "guard", "clip", "detector", "retriever", "pii", "translate", "calibration", "decider", "starcoder"),
}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _validate_base_url(url: Optional[str]) -> Optional[str]:
    if not url:
        return None
    url = url.strip()
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValidationException("Base URL must be an absolute http(s) URL, e.g. http://host.docker.internal:11434")
    return url.rstrip("/")


def _env_key_for(provider_id: str) -> Optional[str]:
    attr = _ENV_KEY_MAP.get(provider_id)
    return getattr(settings, attr, None) if attr else None


def _catalog_models(provider: ProviderSpec) -> List[LLMModelInfo]:
    return [LLMModelInfo(**m.to_dict(), source="catalog") for m in provider.models]


def _state_from_row(row: Optional[LLMProviderConfig]) -> LLMProviderState:
    if row is None:
        return LLMProviderState()
    return LLMProviderState(
        status=row.status,
        model=row.model,
        api_key_masked=row.api_key_masked,
        has_api_key=bool(row.api_key_encrypted),
        base_url=row.base_url,
        is_active=row.is_active,
        last_tested_at=row.last_tested_at,
        last_test_latency_ms=row.last_test_latency_ms,
        last_error=row.last_error,
    )


class LLMConfigService:
    # ------------------------------------------------------------------ read
    @staticmethod
    async def list_providers(db: AsyncSession) -> LLMProvidersResponse:
        rows = (await db.execute(select(LLMProviderConfig))).scalars().all()
        by_provider = {r.provider: r for r in rows}

        providers = [
            LLMProviderInfo(
                id=p.id,
                name=p.name,
                description=p.description,
                requires_api_key=p.requires_api_key,
                api_key_placeholder=p.api_key_placeholder,
                api_key_url=p.api_key_url,
                default_base_url=p.default_base_url,
                base_url_configurable=p.base_url_configurable,
                supports_live_catalog=p.supports_live_catalog,
                live_catalog_requires_key=p.live_catalog_requires_key,
                free_tier_note=p.free_tier_note,
                env_key_detected=bool(_env_key_for(p.id)),
                models=_catalog_models(p),
                config=_state_from_row(by_provider.get(p.id)),
            )
            for p in PROVIDERS
        ]

        runtime = await resolve_runtime_config(force_refresh=True)
        spec = get_provider(runtime.provider)
        active = LLMActiveRuntime(
            provider=runtime.provider,
            provider_name=spec.name if spec else runtime.provider,
            model=runtime.model,
            source=runtime.source,
            api_key_masked=mask_secret(runtime.api_key),
        )
        return LLMProvidersResponse(active=active, providers=providers)

    # ------------------------------------------------------------- save+test
    @staticmethod
    async def test_connection(runtime: LLMRuntimeConfig) -> Dict[str, Any]:
        """Send a tiny prompt through LiteLLM and measure round-trip latency."""
        if runtime.is_offline:
            return {"success": True, "latency_ms": 0, "preview": "OPERATIONAL (offline heuristic engine)"}

        started = time.perf_counter()
        try:
            content, usage = await complete(
                runtime,
                [
                    {"role": "system", "content": TEST_SYSTEM_PROMPT},
                    {"role": "user", "content": TEST_USER_PROMPT},
                ],
                temperature=0,
                max_tokens=512,  # headroom for reasoning models that think before answering
                timeout=settings.LLM_TEST_TIMEOUT_SECONDS,
                num_retries=0,
            )
        except LLMCallError as err:
            return {
                "success": False,
                "latency_ms": int((time.perf_counter() - started) * 1000),
                "error": str(err),
                "error_kind": err.kind,
            }

        preview = (content or "").strip()
        if not preview and usage.get("reasoning_only"):
            preview = "(model responded with reasoning tokens only)"
        return {
            "success": True,
            "latency_ms": int((time.perf_counter() - started) * 1000),
            "preview": preview[:160] or "(empty completion: connection and authentication succeeded)",
        }

    @staticmethod
    async def save_and_test(
        db: AsyncSession,
        provider_id: str,
        model: str,
        api_key: Optional[str],
        base_url: Optional[str],
        activate: bool,
        user: User,
    ) -> LLMSaveTestResponse:
        provider = get_provider(provider_id)
        if not provider:
            raise NotFoundException(f"Unknown LLM provider '{provider_id}'")

        model = (MOCK_MODEL_ID if provider.id == "mock" else model).strip()
        if not model:
            raise ValidationException("A model identifier is required")

        existing = await db.get(LLMProviderConfig, provider.id)
        submitted_key = (api_key or "").strip() or None

        effective_key: Optional[str] = None
        if provider.requires_api_key:
            effective_key = (
                submitted_key
                or (decrypt_secret(existing.api_key_encrypted) if existing else None)
                or _env_key_for(provider.id)
            )
            if not effective_key:
                raise ValidationException(f"An API key is required for {provider.name}")

        if provider.base_url_configurable:
            effective_base = _validate_base_url(base_url) or (existing.base_url if existing else None) or provider.default_base_url
        else:
            effective_base = None  # LiteLLM knows the official endpoint; never allow redirection of keys

        runtime = LLMRuntimeConfig(
            provider=provider.id, model=model, api_key=effective_key, base_url=effective_base, source="database"
        )
        result = await LLMConfigService.test_connection(runtime)
        tested_at = _now()
        masked = mask_secret(effective_key)

        if result["success"]:
            row = existing or LLMProviderConfig(provider=provider.id, model=model)
            row.model = model
            row.base_url = effective_base
            if provider.requires_api_key:
                row.api_key_encrypted = encrypt_secret(effective_key)
                row.api_key_masked = masked
            else:
                row.api_key_encrypted = None
                row.api_key_masked = None
            row.status = "CONFIGURED"
            row.last_tested_at = tested_at
            row.last_test_latency_ms = result["latency_ms"]
            row.last_error = None
            row.updated_by = user.id
            if existing is None:
                db.add(row)

            if activate:
                # Partial unique index allows one active row: clear others first.
                await db.execute(
                    update(LLMProviderConfig)
                    .where(LLMProviderConfig.provider != provider.id)
                    .values(is_active=False)
                )
                await db.flush()
                row.is_active = True
        elif existing is not None:
            # Keep the last known-good key/model, but surface the failed attempt.
            existing.last_tested_at = tested_at
            existing.last_test_latency_ms = result["latency_ms"]
            existing.last_error = result.get("error")
            if not existing.is_active:
                existing.status = "FAILED"

        db.add(
            AuditLog(
                user_id=user.id,
                action="LLM_PROVIDER_SAVE_TEST",
                resource_type="llm_provider",
                resource_id=provider.id,
                details={
                    "model": model,
                    "success": result["success"],
                    "latency_ms": result["latency_ms"],
                    "error_kind": result.get("error_kind"),
                    "activated": bool(result["success"] and activate),
                    "api_key_masked": masked,
                },
            )
        )
        await db.commit()
        invalidate_runtime_cache()

        is_active = bool(result["success"] and activate) or bool(existing and existing.is_active)
        if result["success"]:
            message = (
                f"{provider.name} configured successfully. {model} responded in {result['latency_ms']} ms"
                + (" and is now the active inference provider." if activate else ".")
            )
            status = "CONFIGURED"
        else:
            message = result["error"]
            status = "FAILED"

        return LLMSaveTestResponse(
            success=result["success"],
            provider=provider.id,
            model=model,
            status=status,
            message=message,
            error_kind=result.get("error_kind"),
            latency_ms=result["latency_ms"],
            response_preview=result.get("preview"),
            api_key_masked=masked,
            is_active=is_active,
            tested_at=tested_at,
        )

    # ---------------------------------------------------------------- delete
    @staticmethod
    async def delete_config(db: AsyncSession, provider_id: str, user: User) -> None:
        row = await db.get(LLMProviderConfig, provider_id)
        if row is None:
            raise NotFoundException(f"No stored configuration for provider '{provider_id}'")
        await db.delete(row)
        db.add(
            AuditLog(
                user_id=user.id,
                action="LLM_PROVIDER_DELETED",
                resource_type="llm_provider",
                resource_id=provider_id,
                details={"was_active": row.is_active},
            )
        )
        await db.commit()
        invalidate_runtime_cache()

    # ----------------------------------------------------------- live models
    @staticmethod
    async def fetch_live_models(
        db: AsyncSession,
        provider_id: str,
        api_key: Optional[str] = None,
        base_url: Optional[str] = None,
    ) -> LLMLiveModelsResponse:
        provider = get_provider(provider_id)
        if not provider:
            raise NotFoundException(f"Unknown LLM provider '{provider_id}'")
        if not provider.supports_live_catalog:
            raise ValidationException(f"{provider.name} does not expose a live model catalog")

        existing = await db.get(LLMProviderConfig, provider.id)
        key = (api_key or "").strip() or (decrypt_secret(existing.api_key_encrypted) if existing else None) or _env_key_for(provider.id)
        if provider.live_catalog_requires_key and not key:
            raise ValidationException(f"Enter an API key to browse the live {provider.name} catalog")

        headers = {"Authorization": f"Bearer {key}"} if key else {}
        try:
            async with httpx.AsyncClient(timeout=20.0) as client:
                if provider.id == "openrouter":
                    resp = await client.get("https://openrouter.ai/api/v1/models")
                elif provider.id == "groq":
                    resp = await client.get("https://api.groq.com/openai/v1/models", headers=headers)
                elif provider.id == "openai":
                    resp = await client.get("https://api.openai.com/v1/models", headers=headers)
                elif provider.id == "nvidia_nim":
                    resp = await client.get("https://integrate.api.nvidia.com/v1/models", headers=headers)
                elif provider.id == "deepseek":
                    base = (
                        _validate_base_url(base_url)
                        or (existing.base_url if existing else None)
                        or provider.default_base_url
                    )
                    resp = await client.get(f"{base}/models", headers=headers)
                elif provider.id == "ollama":
                    base = (
                        _validate_base_url(base_url)
                        or (existing.base_url if existing else None)
                        or provider.default_base_url
                    )
                    resp = await client.get(f"{base}/api/tags")
                else:  # pragma: no cover
                    raise ValidationException("Unsupported provider")
        except httpx.HTTPError as exc:
            raise ValidationException(f"Could not reach the {provider.name} model catalog: {type(exc).__name__}")

        if resp.status_code in (401, 403):
            raise ValidationException(f"{provider.name} rejected the API key while listing models")
        if resp.status_code >= 400:
            raise ValidationException(f"{provider.name} model catalog returned HTTP {resp.status_code}")

        payload = resp.json()
        models = LLMConfigService._parse_live_models(provider, payload)
        return LLMLiveModelsResponse(provider=provider.id, count=len(models), models=models, fetched_at=_now())

    @staticmethod
    def _parse_live_models(provider: ProviderSpec, payload: Dict[str, Any]) -> List[LLMModelInfo]:
        models: List[LLMModelInfo] = []
        excludes = _LIVE_EXCLUDE.get(provider.id, ())

        def merge(info: LLMModelInfo) -> LLMModelInfo:
            curated = get_model(provider.id, info.id)
            if curated:
                data = curated.to_dict()
                # Live pricing (when present) wins over curated figures.
                for k in ("input_cost_per_m", "output_cost_per_m", "context_window"):
                    if getattr(info, k) is not None:
                        data[k] = getattr(info, k)
                data["tier"] = info.tier or data["tier"]
                return LLMModelInfo(**data, source="live")
            return info

        if provider.id == "openrouter":
            for m in payload.get("data", []):
                mid = m.get("id", "")
                arch = m.get("architecture") or {}
                outputs = arch.get("output_modalities") or ["text"]
                # Chat agents need text-only completions: skip image / audio / music generators.
                if "text" not in outputs or any(o in outputs for o in ("image", "audio", "video")):
                    continue
                try:
                    pin = float((m.get("pricing") or {}).get("prompt", 0)) * 1_000_000
                    pout = float((m.get("pricing") or {}).get("completion", 0)) * 1_000_000
                except (TypeError, ValueError):
                    continue
                if pin < 0 or pout < 0:  # dynamic routers (openrouter/auto)
                    continue
                params = set(m.get("supported_parameters") or [])
                ctx = m.get("context_length") or 0
                caps = []
                if "response_format" in params or "structured_outputs" in params:
                    caps.append("json_mode")
                if "tools" in params:
                    caps.append("tools")
                if "reasoning" in params:
                    caps.append("reasoning")
                if "image" in (arch.get("input_modalities") or []):
                    caps.append("vision")
                if ctx >= 256_000:
                    caps.append("long_context")
                models.append(merge(LLMModelInfo(
                    id=mid,
                    name=m.get("name") or mid,
                    context_window=ctx or None,
                    input_cost_per_m=round(pin, 4),
                    output_cost_per_m=round(pout, 4),
                    tier=tier_for_cost(pin),
                    capabilities=caps,
                    description=(m.get("description") or "")[:200],
                    source="live",
                )))
        elif provider.id == "ollama":
            for m in payload.get("models", []):
                name = m.get("name") or m.get("model")
                if not name:
                    continue
                size_gb = (m.get("size") or 0) / 1e9
                models.append(merge(LLMModelInfo(
                    id=name, name=name, input_cost_per_m=0, output_cost_per_m=0, tier="free",
                    description=f"Installed locally ({size_gb:.1f} GB)" if size_gb else "Installed locally",
                    source="live",
                )))
        else:
            for m in payload.get("data", []):
                mid = m.get("id", "")
                if not mid or any(x in mid.lower() for x in excludes):
                    continue
                if m.get("active") is False:
                    continue
                if provider.id == "openai" and not mid.startswith(("gpt-", "o1", "o3", "o4", "chatgpt")):
                    continue
                is_free = provider.id == "nvidia_nim"
                models.append(merge(LLMModelInfo(
                    id=mid,
                    name=mid,
                    context_window=m.get("context_window"),
                    input_cost_per_m=0.0 if is_free else None,
                    output_cost_per_m=0.0 if is_free else None,
                    tier="free" if is_free else None,
                    description=f"Owned by {m.get('owned_by')}" if m.get("owned_by") else "",
                    source="live",
                )))

        if provider.id == "deepseek" and any("deepseek" in m.id.lower() for m in models):
            # a multi-vendor host lists everything it serves: keep only the DeepSeek models
            models = [m for m in models if "deepseek" in m.id.lower()]

        tier_rank = {"free": 0, "budget": 1, "standard": 2, "premium": 3}
        models.sort(key=lambda x: (
            not x.recommended,
            tier_rank.get(x.tier or "", 4),
            x.input_cost_per_m if x.input_cost_per_m is not None else 1e9,
            x.id,
        ))
        return models
