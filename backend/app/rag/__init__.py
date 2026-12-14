"""SENTRIX AI knowledge ingestion & retrieval (LightRAG-style graph-augmented RAG).

Pipeline:  parse (PDF/DOCX/TXT/MD/text) -> structure-aware token chunking
           -> chunk embeddings -> entity & relation extraction (LLM or heuristic)
           -> graph merge (dedupe by normalized name) -> entity/relation embeddings
           -> persist (Postgres) -> in-memory dual-level index rebuild.

Retrieval: naive (chunks), local (entities -> 1-hop relations -> chunks),
           global (relations -> endpoint entities -> chunks), hybrid, mix.
"""
