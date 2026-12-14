"""Backward-compatible facade over the graph-augmented retriever (``app.rag``).

Older call sites use ``FAISSVectorStore.get_instance().search(...)``; they now get chunks
from LightRAG-style ``mix`` retrieval (vector + knowledge-graph) over the pipeline index.
"""
from typing import Any, Dict, List, Optional

from app.rag.index import get_index
from app.rag.retriever import RetrievalResult, retrieve


class FAISSVectorStore:
    _instance: Optional["FAISSVectorStore"] = None

    @classmethod
    def get_instance(cls) -> "FAISSVectorStore":
        if cls._instance is None:
            cls._instance = FAISSVectorStore()
        return cls._instance

    @property
    def metadata(self) -> List[Dict[str, Any]]:
        return get_index().chunks

    def retrieve(self, query: str, top_k: int = 4, mode: str = "mix",
                 threshold: float = 0.0) -> RetrievalResult:
        return retrieve(query, mode=mode, top_k=top_k, threshold=threshold)

    def search(self, query: str, top_k: int = 4, threshold: float = 0.25) -> List[Dict[str, Any]]:
        return self.retrieve(query, top_k=top_k, threshold=threshold).chunks
