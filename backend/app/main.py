from contextlib import asynccontextmanager
from datetime import datetime, timezone
import logging
from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.agents.router import router as agents_router
from app.assistant.router import router as assistant_router
from app.auth.router import router as auth_router
from app.core.config import settings
from app.core.exceptions import SentrixException
from app.core.logging import setup_logging
from app.events.router import router as events_router
from app.incidents.router import router as incidents_router
from app.knowledge.router import router as knowledge_router
from app.llm.router import router as llm_router
from app.realtime.router import router as realtime_router
from app.reports.router import router as reports_router
from app.intel.router import router as intel_router
from app.weblogs.router import router as weblogs_router
from app.learning.router import router as learning_router
from app.threats.router import router as threats_router
from app.notifications.router import activity_router as notification_activity_router, router as email_router

logger = logging.getLogger("sentrix.main")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Setup structured JSON logging
    setup_logging(debug=settings.APP_DEBUG)
    logger.info(f"Starting {settings.APP_NAME} [Environment: {settings.APP_ENV}]")

    # Warm the embedding model and load (or rebuild) the graph-augmented RAG index
    try:
        import asyncio
        from app.core.database import AsyncSessionLocal
        from app.rag.embeddings import EmbeddingModel
        from app.rag.index import get_index, rebuild_from_db

        model = await asyncio.to_thread(EmbeddingModel.get)
        index = get_index()
        if index.is_empty or index.embedding_model != model.model_name:
            async with AsyncSessionLocal() as session:
                index = await rebuild_from_db(session)
        logger.info(
            f"RAG index {index.version}: {len(index.chunks)} chunks, {len(index.entities)} entities, "
            f"{len(index.relations)} relations (embeddings: {model.model_name})"
        )
    except Exception as e:
        logger.warning(f"RAG index initialization note: {e}")

    # close training runs whose emulations were all reviewed but stayed "awaiting approval"
    try:
        from app.core.database import AsyncSessionLocal
        from app.emulation.service import settle_stuck_runs

        async with AsyncSessionLocal() as session:
            closed = await settle_stuck_runs(session)
            await session.commit()
        if closed:
            logger.info(f"Closed {closed} training run(s) whose emulations were all reviewed")
    except Exception as e:
        logger.warning(f"Training run settle note: {e}")

    yield

    from app.weblogs.hub import hub as weblog_hub
    await weblog_hub.shutdown()
    logger.info(f"Shutting down {settings.APP_NAME}")


app = FastAPI(
    title=settings.APP_NAME,
    description="Production-grade AI-augmented Security Operations Center (SOC) platform",
    version="1.0.0",
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
    lifespan=lifespan
)

# CORS Middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Global Exception Handler
@app.exception_handler(SentrixException)
async def sentrix_exception_handler(request: Request, exc: SentrixException):
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "error": {
                "code": exc.code,
                "message": exc.detail,
                "timestamp": datetime.now(timezone.utc).isoformat()
            }
        },
        headers=exc.headers
    )


@app.exception_handler(Exception)
async def global_unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception(f"Unhandled server error on {request.method} {request.url.path}: {exc}")
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "error": {
                "code": "INTERNAL_SERVER_ERROR",
                "message": "An unexpected server error occurred in SENTRIX AI backend.",
                "timestamp": datetime.now(timezone.utc).isoformat()
            }
        }
    )


# Health & Readiness Endpoints
@app.get("/health", tags=["System Health"])
@app.get("/api/v1/health", tags=["System Health"])
async def health_check():
    try:
        from app.llm.runtime import resolve_runtime_config
        runtime = await resolve_runtime_config()
        ai_provider, ai_model = runtime.provider, runtime.model
    except Exception:
        ai_provider, ai_model = settings.AI_PROVIDER, settings.AI_MODEL
    return {
        "status": "healthy",
        "app": settings.APP_NAME,
        "environment": settings.APP_ENV,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "ai_provider": ai_provider,
        "ai_model": ai_model,
        "version": "1.0.0"
    }


# Include Routers
app.include_router(auth_router, prefix=settings.API_V1_PREFIX)
app.include_router(events_router, prefix=settings.API_V1_PREFIX)
app.include_router(incidents_router, prefix=settings.API_V1_PREFIX)
app.include_router(agents_router, prefix=settings.API_V1_PREFIX)
app.include_router(knowledge_router, prefix=settings.API_V1_PREFIX)
app.include_router(assistant_router, prefix=settings.API_V1_PREFIX)
app.include_router(reports_router, prefix=settings.API_V1_PREFIX)
app.include_router(llm_router, prefix=settings.API_V1_PREFIX)
app.include_router(weblogs_router, prefix=settings.API_V1_PREFIX)
app.include_router(learning_router, prefix=settings.API_V1_PREFIX)
app.include_router(threats_router, prefix=settings.API_V1_PREFIX)
app.include_router(email_router, prefix=settings.API_V1_PREFIX)
app.include_router(notification_activity_router, prefix=settings.API_V1_PREFIX)
app.include_router(intel_router, prefix=settings.API_V1_PREFIX)
# Include WebSockets at both /ws and /api/v1/ws for reverse proxy convenience
app.include_router(realtime_router, prefix=settings.API_V1_PREFIX)
app.include_router(realtime_router)

