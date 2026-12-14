import numpy as np

from app.ai.embeddings import EmbeddingService
from app.ai.vector_store import FAISSVectorStore
from app.rag.embeddings import EmbeddingModel
from app.rag.index import RagIndex, set_index


def test_embedding_generation():
    service = EmbeddingService.get_instance()
    vec = service.embed_text("SSH Brute Force credential stuffing")
    assert len(vec) == service.dim
    assert vec.dtype.name == "float32"
    assert abs(float(np.linalg.norm(vec)) - 1.0) < 1e-4


def test_vector_search_matching():
    model = EmbeddingModel.get()
    chunks = [
        {"id": "c1", "document_id": "test_ssh", "title": "SSH Credential Mitigation",
         "category": "DEFENSIVE_PLAYBOOK", "source": None, "heading": None, "order": 0, "tokens": 20,
         "text": "Adversaries attempt SSH brute force attacks to compromise user passwords and private keys."},
        {"id": "c2", "document_id": "test_sqli", "title": "SQL Injection Prevention",
         "category": "DEFENSIVE_PLAYBOOK", "source": None, "heading": None, "order": 0, "tokens": 20,
         "text": "SQL injection attacks against web applications exploit unvalidated user inputs in database queries."},
    ]
    set_index(RagIndex(
        version="test-compat", embedding_model=model.model_name, dim=model.dim,
        chunk_vecs=model.embed_documents([c["title"] + "\n" + c["text"] for c in chunks]),
        entity_vecs=np.zeros((0, model.dim), dtype=np.float32),
        relation_vecs=np.zeros((0, model.dim), dtype=np.float32),
        chunks=chunks,
    ))
    results = FAISSVectorStore.get_instance().search("brute force ssh password login", top_k=2, threshold=0.0)
    assert len(results) > 0
    assert results[0]["document_id"] == "test_ssh"
