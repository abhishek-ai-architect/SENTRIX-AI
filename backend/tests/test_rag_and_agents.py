import pytest
from app.ai.embeddings import EmbeddingService
from app.ai.vector_store import FAISSVectorStore


def test_embedding_generation():
    service = EmbeddingService.get_instance()
    vec = service.embed_text("SSH Brute Force credential stuffing")
    assert len(vec) == service.dim
    assert vec.dtype.name == "float32"


def test_vector_search_matching():
    store = FAISSVectorStore.get_instance()
    sample_docs = [
        {
            "document_id": "test_ssh",
            "title": "SSH Credential Mitigation",
            "text": "Adversaries attempt SSH brute force attacks to compromise user passwords and private keys.",
            "category": "DEFENSIVE_PLAYBOOK"
        },
        {
            "document_id": "test_sqli",
            "title": "SQL Injection Prevention",
            "text": "SQL injection attacks against web applications exploit unvalidated user inputs in database queries.",
            "category": "DEFENSIVE_PLAYBOOK"
        }
    ]
    store.add_documents(sample_docs)
    results = store.search("brute force ssh password login", top_k=2)
    assert len(results) > 0
    # Top match should be an SSH/Brute Force document
    assert results[0]["document_id"] in ["test_ssh", "doc_mitre_t1110"]

