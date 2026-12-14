# Multi-stage production Dockerfile for SENTRIX AI Backend
FROM python:3.12-slim AS builder

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    libpq-dev \
    curl \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir --user -r requirements.txt

# Final runtime image
FROM python:3.12-slim AS runner


WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    libpq5 \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Copy installed python dependencies from builder
COPY --from=builder /root/.local /root/.local
ENV PATH=/root/.local/bin:$PATH
ENV PYTHONUNBUFFERED=1
ENV PYTHONPATH=/app

# Create data directories for the RAG index snapshot
RUN mkdir -p /app/data/faiss

# Bake the open-source embedding model (ONNX) and the tiktoken encoding into the image so
# the RAG pipeline runs fully offline (no model download at runtime).
ARG EMBEDDING_MODEL=ibm-granite/granite-embedding-small-english-r2
ENV EMBEDDING_MODEL=${EMBEDDING_MODEL} \
    EMBEDDING_CACHE_DIR=/app/models/fastembed \
    TIKTOKEN_CACHE_DIR=/app/models/tiktoken \
    HF_HUB_DISABLE_TELEMETRY=1
RUN python -c "import os; from fastembed import TextEmbedding; \
m = TextEmbedding(os.environ['EMBEDDING_MODEL'], cache_dir=os.environ['EMBEDDING_CACHE_DIR']); \
print('embedding dim', len(next(iter(m.embed(['warmup']))))); \
import tiktoken; tiktoken.get_encoding('cl100k_base')"

# Copy application source code
COPY alembic.ini .
COPY alembic/ alembic/
COPY app/ app/
COPY scripts/ scripts/
COPY tests/ tests/

EXPOSE 8000

# Default entrypoint runs uvicorn server
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]

