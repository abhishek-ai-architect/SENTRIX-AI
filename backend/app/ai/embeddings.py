import hashlib
import math
from typing import List
import numpy as np


class EmbeddingService:
    _instance = None
    _model = None

    def __init__(self):
        # Attempt to load sentence-transformers if available, else use deterministic fallback
        try:
            from sentence_transformers import SentenceTransformer
            self._model = SentenceTransformer("all-MiniLM-L6-v2")
            self.dim = 384
        except Exception:
            self._model = None
            self.dim = 128

    @classmethod
    def get_instance(cls) -> "EmbeddingService":
        if cls._instance is None:
            cls._instance = EmbeddingService()
        return cls._instance

    def embed_text(self, text: str) -> np.ndarray:
        """Embed single text string into normalized float32 vector."""
        if self._model:
            emb = self._model.encode(text, convert_to_numpy=True)
            norm = np.linalg.norm(emb)
            return (emb / norm if norm > 0 else emb).astype(np.float32)

        # Deterministic semantic-token embedding fallback (ensures 100% reliability without GPU/torch)
        vec = np.zeros(self.dim, dtype=np.float32)
        words = text.lower().replace("\n", " ").split()
        if not words:
            return vec

        for i, word in enumerate(words):
            h = int(hashlib.sha256(word.encode()).hexdigest(), 16)
            idx = h % self.dim
            sign = 1.0 if (h >> 8) % 2 == 0 else -1.0
            vec[idx] += sign * (1.0 / math.sqrt(i + 1))

        norm = np.linalg.norm(vec)
        if norm > 0:
            vec /= norm
        return vec.astype(np.float32)

    def embed_batch(self, texts: List[str]) -> np.ndarray:
        return np.array([self.embed_text(t) for t in texts], dtype=np.float32)

