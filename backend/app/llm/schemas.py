from datetime import datetime
from typing import List, Optional
from pydantic import BaseModel, Field


class LLMModelInfo(BaseModel):
    id: str
    name: str
    context_window: Optional[int] = None
    input_cost_per_m: Optional[float] = None
    output_cost_per_m: Optional[float] = None
    tier: Optional[str] = None
    capabilities: List[str] = Field(default_factory=list)
    recommended: bool = False
    description: str = ""
    source: str = "catalog"  # catalog | live


class LLMProviderState(BaseModel):
    """Stored configuration for a provider. Never contains the plaintext key."""
    status: str = "NOT_CONFIGURED"  # NOT_CONFIGURED | CONFIGURED | FAILED
    model: Optional[str] = None
    api_key_masked: Optional[str] = None
    has_api_key: bool = False
    base_url: Optional[str] = None
    is_active: bool = False
    last_tested_at: Optional[datetime] = None
    last_test_latency_ms: Optional[int] = None
    last_error: Optional[str] = None


class LLMProviderInfo(BaseModel):
    id: str
    name: str
    description: str
    requires_api_key: bool
    api_key_placeholder: str
    api_key_url: str
    default_base_url: Optional[str]
    base_url_configurable: bool
    supports_live_catalog: bool
    live_catalog_requires_key: bool
    free_tier_note: str
    env_key_detected: bool = False
    models: List[LLMModelInfo]
    config: LLMProviderState


class LLMActiveRuntime(BaseModel):
    provider: str
    provider_name: str
    model: str
    source: str  # database | environment | default
    api_key_masked: Optional[str] = None


class LLMProvidersResponse(BaseModel):
    active: LLMActiveRuntime
    providers: List[LLMProviderInfo]


class LLMSaveTestRequest(BaseModel):
    model: str = Field(..., min_length=1, max_length=255)
    api_key: Optional[str] = Field(None, max_length=512, description="Leave empty to reuse the stored key")
    base_url: Optional[str] = Field(None, max_length=512)
    activate: bool = True


class LLMSaveTestResponse(BaseModel):
    success: bool
    provider: str
    model: str
    status: str
    message: str
    error_kind: Optional[str] = None
    latency_ms: Optional[int] = None
    response_preview: Optional[str] = None
    api_key_masked: Optional[str] = None
    is_active: bool = False
    tested_at: datetime


class LLMLiveModelsRequest(BaseModel):
    api_key: Optional[str] = Field(None, max_length=512)
    base_url: Optional[str] = Field(None, max_length=512)


class LLMLiveModelsResponse(BaseModel):
    provider: str
    count: int
    models: List[LLMModelInfo]
    fetched_at: datetime
