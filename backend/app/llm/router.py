from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_admin, get_current_user
from app.core.database import get_db
from app.llm.schemas import (
    LLMLiveModelsRequest,
    LLMLiveModelsResponse,
    LLMProvidersResponse,
    LLMSaveTestRequest,
    LLMSaveTestResponse,
)
from app.llm.service import LLMConfigService
from app.models.user import User

router = APIRouter(prefix="/llm", tags=["LLM Providers & Models"])


@router.get("/providers", response_model=LLMProvidersResponse)
async def list_llm_providers(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Provider and model catalog (cost and capabilities), stored config status with masked keys, and the active runtime."""
    return await LLMConfigService.list_providers(db)


@router.post("/providers/{provider_id}/save-test", response_model=LLMSaveTestResponse)
async def save_and_test_llm_provider(
    provider_id: str,
    payload: LLMSaveTestRequest,
    current_admin: User = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    """Test the configuration with a live completion. It is persisted (key encrypted) and optionally activated only if the test succeeds."""
    return await LLMConfigService.save_and_test(
        db,
        provider_id=provider_id,
        model=payload.model,
        api_key=payload.api_key,
        base_url=payload.base_url,
        activate=payload.activate,
        user=current_admin,
    )


@router.delete("/providers/{provider_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_llm_provider_config(
    provider_id: str,
    current_admin: User = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    """Remove a stored provider configuration and its encrypted API key."""
    await LLMConfigService.delete_config(db, provider_id, current_admin)


@router.post("/providers/{provider_id}/models/live", response_model=LLMLiveModelsResponse)
async def fetch_live_llm_models(
    provider_id: str,
    payload: LLMLiveModelsRequest,
    current_admin: User = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    """Fetch the provider's current model list (OpenRouter includes live pricing)."""
    return await LLMConfigService.fetch_live_models(db, provider_id, payload.api_key, payload.base_url)
