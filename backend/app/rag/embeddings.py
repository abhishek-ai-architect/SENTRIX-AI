"""Local embedding model (fastembed / ONNX Runtime, no torch, no API calls).

Default: ``ibm-granite/granite-embedding-small-english-r2`` (Apache-2.0, 384-dim,
8192-token context, ModernBERT backbone).  The weights are downloaded into the Docker
image at build time (EMBEDDING_CACHE_DIR), so the runtime never needs internet access.

If the model cannot be loaded (e.g. unit tests outside Docker), a deterministic hashed
bag-of-words embedder is used and labelled ``sentrix-hash-v1`` so vectors from the two
models are never mixed in one index.
"""
from __future__ import annotations

import hashlib
import logging
import math
import os
import re
import threading
from typing import List, Optional, Sequence

import numpy as np

from app.core.config import settings

logger = logging.getLogger("sentrix.rag.embeddings")

HASH_MODEL_NAME = "sentrix-hash-v1"
HASH_DIM = 384
_TOKEN = re.compile(r"[a-z0-9][a-z0-9._-]*")

# Models that expect an instruction prefix on queries (not on passages).
_QUERY_PREFIXES = {
    "BAAI/bge-small-en-v1.5": "Represent this sentence for searching relevant passages: ",
    "BAAI/bge-base-en-v1.5": "Represent this sentence for searching relevant passages: ",
    "BAAI/bge-large-en-v1.5": "Represent this sentence for searching relevant passages: ",
    "nomic-ai/nomic-embed-text-v1.5": "search_query: ",
}
_PASSAGE_PREFIXES = {"nomic-ai/nomic-embed-text-v1.5": "search_document: "}


def _l2_normalize(matrix: np.ndarray) -> np.ndarray:
    norms = np.linalg.norm(matrix, axis=1, keepdims=True)
    norms[norms == 0] = 1.0
    return (matrix / norms).astype(np.float32)


class EmbeddingModel:
    _instance: Optional["EmbeddingModel"] = None
    _lock = threading.Lock()

    def __init__(self, model_name: Optional[str] = None, allow_fallback: bool = True):
        self.requested_model = model_name or settings.EMBEDDING_MODEL
        self._model = None
        self.model_name = HASH_MODEL_NAME
        self.dim = HASH_DIM
        self._encode_lock = threading.Lock()
        if os.environ.get("SENTRIX_EMBEDDINGS_DISABLED") == "1":
            logger.info("Embedding model disabled by environment; using %s", HASH_MODEL_NAME)
            return
        try:
            from fastembed import TextEmbedding

            cache_dir = settings.EMBEDDING_CACHE_DIR
            os.makedirs(cache_dir, exist_ok=True)
            self._model = TextEmbedding(model_name=self.requested_model, cache_dir=cache_dir)
            probe = next(iter(self._model.embed(["probe"])))
            self.dim = int(len(probe))
            self.model_name = self.requested_model
            logger.info("Loaded embedding model %s (dim=%d)", self.model_name, self.dim)
        except Exception as exc:
            if not allow_fallback:
                raise
            self._model = None
            logger.warning(
                "Embedding model %s unavailable (%s); falling back to %s",
                self.requested_model, exc.__class__.__name__, HASH_MODEL_NAME,
            )

    @classmethod
    def get(cls) -> "EmbeddingModel":
        if cls._instance is None:
            with cls._lock:
                if cls._instance is None:
                    cls._instance = EmbeddingModel()
        return cls._instance

    @classmethod
    def reset(cls) -> None:
        cls._instance = None

    @property
    def is_neural(self) -> bool:
        return self._model is not None

    def embed_documents(self, texts: Sequence[str]) -> np.ndarray:
        if not texts:
            return np.zeros((0, self.dim), dtype=np.float32)
        if self._model is None:
            return _l2_normalize(np.array([_hash_embed(t) for t in texts], dtype=np.float32))
        prefix = _PASSAGE_PREFIXES.get(self.model_name, "")
        with self._encode_lock:  # ONNX session is shared; serialize to cap memory/CPU spikes
            vectors = list(self._model.embed(
                [prefix + t for t in texts], batch_size=settings.EMBEDDING_BATCH_SIZE
            ))
        return _l2_normalize(np.array(vectors, dtype=np.float32))

    def embed_query(self, text: str) -> np.ndarray:
        if self._model is None:
            return _l2_normalize(np.array([_hash_embed(text)], dtype=np.float32))[0]
        prefix = _QUERY_PREFIXES.get(self.model_name, "")
        with self._encode_lock:
            vector = next(iter(self._model.embed([prefix + text])))
        return _l2_normalize(np.array([vector], dtype=np.float32))[0]


def _hash_embed(text: str) -> np.ndarray:
    """Deterministic signed feature hashing over unigrams + bigrams (offline fallback)."""
    vec = np.zeros(HASH_DIM, dtype=np.float32)
    tokens = _TOKEN.findall(text.lower())
    features: List[str] = tokens + [f"{a} {b}" for a, b in zip(tokens, tokens[1:])]
    for feature in features:
        h = int.from_bytes(hashlib.blake2b(feature.encode(), digest_size=8).digest(), "big")
        vec[h % HASH_DIM] += (1.0 if (h >> 32) & 1 else -1.0) * (0.5 if " " in feature else 1.0)
    return vec / math.sqrt(max(len(features), 1))


def to_bytes(vector: np.ndarray) -> bytes:
    return np.asarray(vector, dtype=np.float32).tobytes()


def from_bytes(blob: bytes, dim: int) -> Optional[np.ndarray]:
    if not blob:
        return None
    vec = np.frombuffer(blob, dtype=np.float32)
    return vec if vec.shape[0] == dim else None
