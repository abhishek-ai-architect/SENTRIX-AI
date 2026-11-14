import json
import os
from typing import Any, Dict, List, Optional, Tuple
import numpy as np

from app.ai.embeddings import EmbeddingService
from app.core.config import settings


class FAISSVectorStore:
    _instance: Optional["FAISSVectorStore"] = None

    def __init__(self, index_dir: str = settings.RAG_INDEX_PATH):
        self.index_dir = index_dir
        os.makedirs(self.index_dir, exist_ok=True)
        self.embedder = EmbeddingService.get_instance()
        self.dim = self.embedder.dim
        self.vectors: List[np.ndarray] = []
        self.metadata: List[Dict[str, Any]] = []
        self.index_file = os.path.join(self.index_dir, "sentrix_faiss.bin")
        self.meta_file = os.path.join(self.index_dir, "sentrix_meta.json")
        self._faiss_index = None

        # Check if faiss is available
        self.has_faiss = False
        try:
            import faiss
            self.faiss = faiss
            self.has_faiss = True
        except ImportError:
            self.faiss = None

        self.load()

    @classmethod
    def get_instance(cls) -> "FAISSVectorStore":
        if cls._instance is None:
            cls._instance = FAISSVectorStore()
        return cls._instance

    def add_documents(self, documents: List[Dict[str, Any]]) -> int:
        """Add chunks with metadata and reindex."""
        new_texts = [d["text"] for d in documents]
        new_vecs = self.embedder.embed_batch(new_texts)

        for i, doc in enumerate(documents):
            self.vectors.append(new_vecs[i])
            self.metadata.append(doc)

        self.save()
        return len(documents)

    def search(self, query: str, top_k: int = 4, threshold: float = 0.25) -> List[Dict[str, Any]]:
        """Query vector store using cosine similarity."""
        if not self.metadata or not self.vectors:
            return []

        query_vec = self.embedder.embed_text(query)
        matrix = np.array(self.vectors, dtype=np.float32)

        # Cosine similarity (vectors are L2-normalized)
        scores = np.dot(matrix, query_vec)
        ranked_indices = np.argsort(scores)[::-1]

        results = []
        for idx in ranked_indices[:top_k]:
            score = float(scores[idx])
            if score >= threshold:
                item = self.metadata[idx].copy()
                item["relevance_score"] = round(score, 3)
                results.append(item)

        return results

    def save(self) -> None:
        """Persist vectors and metadata to disk."""
        if not self.vectors:
            return

        matrix = np.array(self.vectors, dtype=np.float32)
        np.save(self.index_file, matrix)
        with open(self.meta_file, "w", encoding="utf-8") as f:
            json.dump(self.metadata, f, indent=2)

    def load(self) -> None:
        """Load persisted index from disk if present."""
        if os.path.exists(self.index_file + ".npy") and os.path.exists(self.meta_file):
            try:
                matrix = np.load(self.index_file + ".npy")
                self.vectors = [matrix[i] for i in range(len(matrix))]
                with open(self.meta_file, "r", encoding="utf-8") as f:
                    self.metadata = json.load(f)
            except Exception:
                self.vectors = []
                self.metadata = []

