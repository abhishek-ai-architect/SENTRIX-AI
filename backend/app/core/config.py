import os
from typing import List, Optional
from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import Field, field_validator


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False
    )

    APP_ENV: str = "development"
    APP_NAME: str = "SENTRIX AI"
    APP_DEBUG: bool = False
    API_V1_PREFIX: str = "/api/v1"

    # Database
    DATABASE_URL: str = Field(
        default="postgresql+asyncpg://sentrix:sentrix_dev_password_change_me@postgres:5432/sentrix"
    )
    # Sync fallback for Alembic
    DATABASE_URL_SYNC: Optional[str] = None

    @field_validator("DATABASE_URL_SYNC", mode="before")
    @classmethod
    def assemble_sync_db_url(cls, v: Optional[str], info) -> str:
        if v:
            return v
        db_url = info.data.get("DATABASE_URL", "")
        if db_url.startswith("postgresql+asyncpg://"):
            return db_url.replace("postgresql+asyncpg://", "postgresql+psycopg2://")
        elif db_url.startswith("sqlite+aiosqlite://"):
            return db_url.replace("sqlite+aiosqlite://", "sqlite://")
        return db_url or "postgresql+psycopg2://sentrix:sentrix_dev_password_change_me@postgres:5432/sentrix"

    # Redis & Celery
    REDIS_URL: str = "redis://redis:6379/0"
    CELERY_BROKER_URL: str = "redis://redis:6379/1"
    CELERY_RESULT_BACKEND: str = "redis://redis:6379/2"

    # Security & JWT
    JWT_SECRET_KEY: str = "sentrix_super_secret_jwt_signing_key_replace_in_prod_at_least_32_chars"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    REMEMBER_ME_EXPIRE_DAYS: int = 30
    COOKIE_SECURE: bool = False  # Set to True in HTTPS production
    COOKIE_SAMESITE: str = "lax"
    COOKIE_DOMAIN: Optional[str] = None

    # Initial Admin Bootstrap
    INITIAL_ADMIN_USERNAME: str = "admin"
    INITIAL_ADMIN_EMAIL: str = "admin@sentrix.local"
    INITIAL_ADMIN_PASSWORD: str = "AdminSecurePassword2026!"

    # AI & RAG Configuration
    # Bootstrap defaults only: the active provider/model/key configured in
    # Settings > AI Models (stored encrypted in llm_provider_configs) takes precedence.
    AI_PROVIDER: str = "mock"  # mock | openrouter | groq | openai | nvidia_nim | deepseek | ollama
    AI_MODEL: str = "google/gemma-4-31b-it:free"
    OPENROUTER_API_KEY: Optional[str] = None
    GROQ_API_KEY: Optional[str] = None
    OPENAI_API_KEY: Optional[str] = None
    NVIDIA_NIM_API_KEY: Optional[str] = None
    DEEPSEEK_API_KEY: Optional[str] = None
    # Official API by default; point it at any OpenAI-compatible host that serves DeepSeek models.
    DEEPSEEK_BASE_URL: str = "https://api.deepseek.com"
    OLLAMA_BASE_URL: str = "http://host.docker.internal:11434"
    # Secret used to encrypt provider API keys at rest (falls back to JWT_SECRET_KEY)
    LLM_ENCRYPTION_KEY: Optional[str] = None
    LLM_REQUEST_TIMEOUT_SECONDS: int = 60
    LLM_TEST_TIMEOUT_SECONDS: int = 30
    LLM_CONNECT_TIMEOUT_SECONDS: int = 6
    RAG_VECTOR_BACKEND: str = "faiss"
    RAG_INDEX_PATH: str = "/app/data/faiss"

    # RAG ingestion pipeline (LightRAG-style chunk -> embed -> entity/relation graph)
    # Open-source ONNX embedding model served by fastembed (no torch, CPU friendly).
    # Granite R2: Apache-2.0, 384-dim, 8192-token window, strong retrieval for its size.
    EMBEDDING_MODEL: str = "ibm-granite/granite-embedding-small-english-r2"
    EMBEDDING_CACHE_DIR: str = "/app/models/fastembed"
    EMBEDDING_BATCH_SIZE: int = 32
    RAG_CHUNK_TOKEN_SIZE: int = 800
    RAG_CHUNK_OVERLAP_TOKENS: int = 120
    RAG_MAX_UPLOAD_MB: int = 20
    RAG_MAX_DOCUMENT_TOKENS: int = 400_000
    # Use the active LLM (Settings > AI Models) for entity/relation extraction; the
    # deterministic security-domain extractor is used when it is offline or fails.
    RAG_LLM_EXTRACTION: bool = True

    # Threat emulation sandbox (isolated container that runs emulation code)
    SANDBOX_URL: str = ""
    # Public address of the web UI, used for links in notification emails.
    PUBLIC_APP_URL: str = "http://localhost:8080"
    # Logo shown in alert emails (must be a public https URL: mail clients load it from the internet).
    EMAIL_LOGO_URL: str = "https://ik.imagekit.io/hvkumkcym/logo.png"
    # Run emulation code in a local subprocess when no sandbox service is configured.
    # Tests and local development only: production must use the isolated sandbox container.
    SANDBOX_ALLOW_LOCAL: bool = False
    # AI-written emulations (Rebuild with AI / rewrite): attempts and a hard time budget, after
    # which the build falls back to the template. Training itself is template-first (no AI code).
    EMULATION_MAX_ATTEMPTS: int = 2
    EMULATION_AI_BUDGET_SECONDS: int = 90
    RAG_EXTRACTION_CONCURRENCY: int = 4
    RAG_EXTRACTION_MAX_CHUNKS_LLM: int = 200

    # CORS
    CORS_ORIGINS: List[str] = [
        "http://localhost:5173",
        "http://localhost:3000",
        "http://localhost:80",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:80",
    ]


settings = Settings()

