"""Backward-compatible alias: embeddings now come from ``app.rag.embeddings``."""
import numpy as np

from app.rag.embeddings import EmbeddingModel


class EmbeddingService:
    """Thin wrapper kept for older imports; delegates to the shared EmbeddingModel."""

    @classmethod
    def get_instance(cls) -> "EmbeddingService":
        return cls()

    @property
    def dim(self) -> int:
        return EmbeddingModel.get().dim

    def embed_text(self, text: str) -> np.ndarray:
        return EmbeddingModel.get().embed_documents([text])[0]

    def embed_batch(self, texts):
        return EmbeddingModel.get().embed_documents(list(texts))
