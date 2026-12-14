"""Unit tests for the LightRAG-style ingestion pipeline (no database required)."""
import io
import re

import numpy as np
import pytest

from app.rag.chunker import chunk_text, embedding_text, split_sentences
from app.rag.embeddings import EmbeddingModel
from app.rag.extraction import (
    _parse_llm_payload,
    extract_chunks,
    heuristic_extract,
    merge_extractions,
    normalize_entity_key,
)
from app.rag.index import RagIndex, set_index
from app.rag.parsers import DocumentParseError, parse_pasted_text, parse_upload
from app.rag.pipeline import _recompute_entity, _summarize, entity_id, relation_id
from app.rag.retriever import retrieve
from app.rag.tokenizer import count_tokens


# --------------------------------------------------------------------------- helpers
def make_pdf(pages):
    """Build a minimal valid multi-page PDF with Helvetica text (no external deps)."""
    objects = []
    kids = []
    font_obj = 3 + 2 * len(pages)
    for i, lines in enumerate(pages):
        page_no, content_no = 3 + 2 * i, 4 + 2 * i
        kids.append(f"{page_no} 0 R")
        ops = ["BT", "/F1 11 Tf", "72 760 Td", "14 TL"]
        for line in lines:
            safe = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
            ops.append(f"({safe}) Tj T*")
        ops.append("ET")
        stream = "\n".join(ops).encode("latin-1")
        objects.append((page_no, f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
                                 f"/Contents {content_no} 0 R /Resources << /Font << /F1 {font_obj} 0 R >> >> >>".encode()))
        objects.append((content_no, b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream"))
    objects.insert(0, (2, f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(pages)} >>".encode()))
    objects.insert(0, (1, b"<< /Type /Catalog /Pages 2 0 R >>"))
    objects.append((font_obj, b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"))
    objects.sort()
    out = io.BytesIO()
    out.write(b"%PDF-1.4\n")
    offsets = {}
    for num, body in objects:
        offsets[num] = out.tell()
        out.write(f"{num} 0 obj\n".encode() + body + b"\nendobj\n")
    xref = out.tell()
    out.write(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode())
    for num in range(1, len(objects) + 1):
        out.write(f"{offsets[num]:010d} 00000 n \n".encode())
    out.write(f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode())
    return out.getvalue()


def make_docx():
    import docx

    document = docx.Document()
    document.add_heading("LockBit 3.0 Threat Research", level=1)
    document.add_paragraph("LockBit affiliates exploit CVE-2023-4966 (Citrix Bleed) for initial access.")
    document.add_heading("Mitigations", level=2)
    document.add_paragraph("Enforce multi-factor authentication on VPN gateways.", style="List Bullet")
    table = document.add_table(rows=2, cols=2)
    table.cell(0, 0).text, table.cell(0, 1).text = "Indicator", "Type"
    table.cell(1, 0).text, table.cell(1, 1).text = "185.220.101.4", "C2 IP"
    buf = io.BytesIO()
    document.save(buf)
    return buf.getvalue()


SAMPLE = """# Volt Typhoon Living-off-the-Land Report

Volt Typhoon is a state-sponsored actor that targets critical infrastructure. The group uses \
living off the land techniques such as PowerShell and WMI to evade EDR detection.

## Initial Access

Volt Typhoon exploits CVE-2024-3400 in Palo Alto Networks firewalls for Initial Access. \
After exploitation the actor deploys a web shell and harvests credentials with Mimikatz (T1003.001).

## Mitigations

Apply patch management for internet-facing appliances. Enforce multi-factor authentication and \
network segmentation to limit Lateral Movement over RDP and SMB.
"""


# --------------------------------------------------------------------------- parsers
def test_parse_txt_and_pasted_text_normalizes():
    parsed = parse_upload("notes.txt", "Line one\r\n\r\n\r\n\r\nLine two ﬁnding".encode("utf-8"))
    assert parsed.source_type == "TXT"
    assert parsed.text == "Line one\n\nLine two finding"
    assert parse_pasted_text("  " + SAMPLE).source_type == "TEXT"
    with pytest.raises(DocumentParseError):
        parse_pasted_text("too short")


def test_parse_pdf_strips_headers_and_page_numbers():
    pages = [["ACME Threat Intel - Confidential", f"Page body {i} mentions LockBit ransomware activity.",
              "and continues on a wrapped line.", f"{i}"] for i in range(1, 5)]
    parsed = parse_upload("report.pdf", make_pdf(pages))
    assert parsed.source_type == "PDF"
    assert parsed.page_count == 4
    assert "Confidential" not in parsed.text          # running header removed
    assert not re.search(r"^\d+$", parsed.text, re.M)  # page numbers removed
    assert "Page body 3 mentions LockBit" in parsed.text


def test_parse_docx_keeps_headings_lists_and_tables():
    parsed = parse_upload("research.docx", make_docx())
    assert parsed.source_type == "DOCX"
    assert "# LockBit 3.0 Threat Research" in parsed.text
    assert "## Mitigations" in parsed.text
    assert "- Enforce multi-factor authentication" in parsed.text
    assert "| 185.220.101.4 | C2 IP |" in parsed.text


@pytest.mark.parametrize("name,data,message", [
    ("old.doc", b"\xd0\xcf\x11\xe0", "Legacy .doc"),
    ("image.png", b"\x89PNG", "Unsupported file type"),
    ("fake.pdf", b"hello world", "valid PDF"),
    ("fake.docx", b"not a zip", "valid .docx"),
    ("empty.txt", b"", "empty"),
])
def test_parse_rejects_bad_uploads(name, data, message):
    with pytest.raises(DocumentParseError, match=message):
        parse_upload(name, data)


# --------------------------------------------------------------------------- chunker
def test_chunks_respect_token_budget_and_cover_all_text():
    long_text = SAMPLE + "\n\n" + "\n\n".join(
        f"Paragraph {i}. " + " ".join(f"Sentence {i}.{j} about ransomware containment steps." for j in range(12))
        for i in range(25)
    )
    chunks = chunk_text(long_text, chunk_tokens=200, overlap_tokens=40)
    assert len(chunks) > 5
    assert all(c.tokens <= 200 for c in chunks)
    assert [c.order for c in chunks] == list(range(len(chunks)))
    # every sentence of the source survives chunking (nothing is lost)
    joined = " ".join(c.content for c in chunks)
    for i in range(25):
        assert f"Sentence {i}.11 about ransomware" in joined


def test_overlap_is_sentence_aligned_and_bounded():
    text = " ".join(f"Event {i} shows beaconing to the C2 server at interval {i}." for i in range(120))
    chunks = chunk_text(text, chunk_tokens=150, overlap_tokens=30)
    for prev, nxt in zip(chunks, chunks[1:]):
        first_sentence = split_sentences(nxt.content)[0]
        assert first_sentence in prev.content           # starts with a whole previous sentence
        assert count_tokens(first_sentence) <= 30


def test_chunks_track_heading_paths_and_pack_small_sections():
    # Budget too small for two sections together: every section starts its own chunk.
    chunks = chunk_text(SAMPLE, chunk_tokens=64, overlap_tokens=10)
    headings = [c.heading for c in chunks]
    assert "Volt Typhoon Living-off-the-Land Report > Initial Access" in headings
    assert "Volt Typhoon Living-off-the-Land Report > Mitigations" in headings
    assert all(c.tokens <= 64 for c in chunks)
    # Generous budget: small adjacent sections are packed together, headings stay inline.
    packed = chunk_text(SAMPLE, chunk_tokens=800, overlap_tokens=100)
    assert len(packed) == 1 and "## Mitigations" in packed[0].content
    ctx = embedding_text("Volt Typhoon report", chunks[-1])
    assert ctx.startswith("Volt Typhoon report")


def test_split_sentences_keeps_abbreviations():
    assert split_sentences("Tools e.g. Mimikatz were used. Then RDP was abused.") == [
        "Tools e.g. Mimikatz were used.", "Then RDP was abused."]


# --------------------------------------------------------------------------- extraction
def test_heuristic_extracts_security_entities_and_relations():
    result = heuristic_extract(SAMPLE.replace("\n", " "))
    names = {normalize_entity_key(e.name): e.entity_type for e in result.entities}
    assert names["volt typhoon"] == "THREAT_ACTOR"
    assert names["cve-2024-3400"] == "VULNERABILITY"
    assert names["t1003.001"] == "TECHNIQUE"
    assert names["mimikatz"] == "TOOL"
    assert names["rdp"] == "PROTOCOL"
    assert names["multi-factor authentication"] == "MITIGATION"
    assert names["initial access"] == "TACTIC"
    pairs = {tuple(sorted((normalize_entity_key(r.source), normalize_entity_key(r.target))))
             for r in result.relations}
    assert ("cve-2024-3400", "volt typhoon") in pairs
    exploit = next(r for r in result.relations
                   if {normalize_entity_key(r.source), normalize_entity_key(r.target)} == {"volt typhoon", "cve-2024-3400"})
    assert "exploits" in exploit.keywords


def test_heuristic_avoids_common_word_false_positives():
    text = "The hive of user ids had an impact on discovery of royal documents."
    names = {normalize_entity_key(e.name) for e in heuristic_extract(text).entities}
    assert not names & {"hive", "ids", "impact", "discovery", "royal"}


def test_llm_payload_parsing_and_merge_with_strict_identifiers():
    payload = {
        "entities": [{"name": "Volt Typhoon", "type": "threat actor", "description": "PRC actor."},
                     {"name": "bad", "type": "NOT_A_TYPE", "description": ""}],
        "relationships": [{"source": "Volt Typhoon", "target": "KV Botnet", "keywords": "infrastructure",
                           "description": "Uses KV botnet.", "strength": 8}],
    }
    llm = _parse_llm_payload(payload)
    types = {e.name: e.entity_type for e in llm.entities}
    assert types["Volt Typhoon"] == "THREAT_ACTOR"
    assert types["bad"] == "CONCEPT"
    assert types["KV Botnet"] == "CONCEPT"  # implicit endpoint added
    merged = merge_extractions(llm, heuristic_extract(SAMPLE))
    merged_names = {normalize_entity_key(e.name) for e in merged.entities}
    assert "cve-2024-3400" in merged_names  # exact identifier recovered from heuristic pass


@pytest.mark.asyncio
async def test_extract_chunks_without_runtime_uses_heuristic():
    progress = []

    async def cb(done, total):
        progress.append((done, total))

    results, method = await extract_chunks([SAMPLE, "LockBit uses Cobalt Strike."], "t", runtime=None, progress_cb=cb)
    assert method.startswith("heuristic")
    assert progress[-1] == (2, 2)
    assert any(e.name == "Cobalt Strike" for e in results[1].entities)


# --------------------------------------------------------------------------- graph merge helpers
def test_entity_ids_are_stable_and_relations_undirected():
    assert entity_id("LockBit") == entity_id("  lockbit ")
    assert relation_id("a", "b") == relation_id("b", "a")


def test_recompute_entity_prefers_specific_type_and_dedupes_descriptions():
    class E:  # lightweight stand-in for the ORM row
        name = "LockBit"
        fragments = [
            {"d": "d1", "c": "c1", "t": "Ransomware family.", "y": "CONCEPT"},
            {"d": "d2", "c": "c2", "t": "Ransomware family.", "y": "MALWARE"},
            {"d": "d2", "c": "c3", "t": "Uses StealBit for exfiltration.", "y": "MALWARE"},
        ]
    e = E()
    _recompute_entity(e)
    assert e.entity_type == "MALWARE"
    assert e.description == "Ransomware family. Uses StealBit for exfiltration."
    assert e.document_ids == ["d1", "d2"]
    assert e.source_chunk_ids == ["c1", "c2", "c3"]
    assert _summarize([{"t": "x" * 50}] * 3, limit=60) == "x" * 50


# --------------------------------------------------------------------------- retrieval
def _build_index():
    model = EmbeddingModel.get()
    docs = {
        "ransom": ("Ransomware Playbook", "Isolate hosts infected by LockBit ransomware. Disable SMB and verify immutable backups."),
        "ssh": ("SSH Hardening", "Block brute force attempts against SSH bastions with fail2ban and MFA."),
        "volt": ("Volt Typhoon", "Volt Typhoon exploits CVE-2024-3400 on edge firewalls for initial access."),
    }
    chunks = [{"id": f"chunk-{k}", "document_id": k, "title": t, "category": "THREAT_INTEL", "source": None,
               "heading": None, "order": 0, "tokens": 20, "text": body} for k, (t, body) in docs.items()]
    entities = [
        {"id": "ent-lockbit", "name": "LockBit", "type": "MALWARE", "description": "Ransomware family.",
         "chunk_ids": ["chunk-ransom"], "document_ids": ["ransom"]},
        {"id": "ent-cve", "name": "CVE-2024-3400", "type": "VULNERABILITY", "description": "PAN-OS command injection.",
         "chunk_ids": ["chunk-volt"], "document_ids": ["volt"]},
        {"id": "ent-volt", "name": "Volt Typhoon", "type": "THREAT_ACTOR", "description": "State-sponsored actor.",
         "chunk_ids": ["chunk-volt"], "document_ids": ["volt"]},
    ]
    relations = [{"id": "rel-1", "src_id": "ent-cve", "tgt_id": "ent-volt", "src": "CVE-2024-3400",
                  "tgt": "Volt Typhoon", "keywords": "exploits, initial access",
                  "description": "Volt Typhoon exploits CVE-2024-3400.", "weight": 2.0,
                  "chunk_ids": ["chunk-volt"], "document_ids": ["volt"]}]
    index = RagIndex(
        version="test", embedding_model=model.model_name, dim=model.dim,
        chunk_vecs=model.embed_documents([c["title"] + "\n" + c["text"] for c in chunks]),
        entity_vecs=model.embed_documents([f"{e['name']}\n{e['description']}" for e in entities]),
        relation_vecs=model.embed_documents([f"{r['keywords']}\t{r['src']}\n{r['tgt']}\n{r['description']}" for r in relations]),
        chunks=chunks, entities=entities, relations=relations,
    )
    set_index(index)
    return index


@pytest.mark.parametrize("mode", ["naive", "local", "global", "hybrid", "mix"])
def test_retrieval_modes_return_relevant_chunk(mode):
    index = _build_index()
    result = retrieve("How do we contain LockBit ransomware?", mode=mode, top_k=2, index=index)
    if mode == "global":
        assert result.relations  # high-level keywords hit relations
    else:
        assert result.chunks[0]["document_id"] == "ransom"


def test_exact_identifier_routes_through_graph():
    index = _build_index()
    result = retrieve("CVE-2024-3400", mode="local", top_k=1, index=index)
    assert result.entities[0]["name"] == "CVE-2024-3400"
    assert result.entities[0]["score"] == 1.0
    assert result.chunks[0]["document_id"] == "volt"
    assert "graph" in result.chunks[0]["retrieval"]
    assert any(r["tgt"] == "Volt Typhoon" for r in result.relations)
    assert "Volt Typhoon" in result.context_block()


def test_retrieval_on_empty_or_mismatched_index_is_safe():
    assert retrieve("anything", index=RagIndex()).chunks == []
    model = EmbeddingModel.get()
    other = RagIndex(version="x", embedding_model="other-model", dim=model.dim,
                     chunk_vecs=np.ones((1, model.dim), dtype=np.float32),
                     chunks=[{"id": "c", "document_id": "d", "title": "t", "category": "c", "text": "x"}])
    assert retrieve("anything", index=other.finalize()).chunks == []


# --------------------------------------------------------------------------- LLM extraction path
class _Runtime:
    provider, model, label, is_offline = "openrouter", "test/model", "openrouter/test/model", False


@pytest.mark.asyncio
async def test_llm_extraction_path_parses_fenced_json_and_merges(monkeypatch):
    import app.llm.runtime as runtime_mod
    from app.llm.runtime import reset_circuit_breaker

    reset_circuit_breaker()
    calls = []

    async def fake_complete(runtime, messages, **kwargs):
        calls.append(kwargs)
        body = ('<think>analysing</think>```json\n{"entities": [{"name": "Volt Typhoon", "type": "THREAT_ACTOR", '
                '"description": "PRC state-sponsored actor."}], "relationships": [{"source": "Volt Typhoon", '
                '"target": "CVE-2024-3400", "keywords": "initial access", "description": "Exploits it.", "strength": 9}]}\n```')
        return body, {}

    monkeypatch.setattr(runtime_mod, "complete", fake_complete)
    results, method = await extract_chunks([SAMPLE], "Volt report", runtime=_Runtime())
    assert method.startswith("llm:openrouter/test/model+heuristic")
    assert calls and calls[0]["json_mode"] is True and calls[0]["num_retries"] == 0
    names = {normalize_entity_key(e.name): e for e in results[0].entities}
    assert names["volt typhoon"].description == "PRC state-sponsored actor."  # LLM description wins
    assert "mimikatz" in names                                                # heuristic strict IDs merged
    assert any(r.keywords == "initial access" for r in results[0].relations)


@pytest.mark.asyncio
async def test_llm_extraction_failure_falls_back_and_trips_breaker(monkeypatch):
    import app.llm.runtime as runtime_mod
    from app.llm.runtime import LLMCallError, breaker_open, reset_circuit_breaker

    reset_circuit_breaker()
    attempts = []

    async def failing_complete(runtime, messages, **kwargs):
        attempts.append(1)
        raise LLMCallError("bad key", "AUTHENTICATION")

    monkeypatch.setattr(runtime_mod, "complete", failing_complete)
    results, method = await extract_chunks([SAMPLE, SAMPLE, SAMPLE], "t", runtime=_Runtime(), concurrency=1)
    assert method == "heuristic:sentrix-security-v1"
    assert all(r.entities for r in results)          # heuristic fallback still built the graph
    assert breaker_open(_Runtime())                   # hard failure opened the circuit...
    assert len(attempts) == 1                         # ...so remaining chunks skipped the provider
    reset_circuit_breaker()


# --------------------------------------------------------------------------- graph explorer
def test_graph_explorer_filters_search_and_limit():
    from app.core.exceptions import NotFoundException
    from app.knowledge.graph_explorer import entity_detail, explore

    index = _build_index()
    full = explore(index=index)
    assert {n.name for n in full.nodes} == {"LockBit", "CVE-2024-3400", "Volt Typhoon"}
    assert len(full.edges) == 1 and full.edges[0].source == "ent-cve"
    assert full.type_counts == {"MALWARE": 1, "VULNERABILITY": 1, "THREAT_ACTOR": 1}
    assert {d.id for d in full.documents} == {"ransom", "ssh", "volt"}

    by_doc = explore(document_id="volt", index=index)
    assert {n.name for n in by_doc.nodes} == {"CVE-2024-3400", "Volt Typhoon"}

    by_type = explore(types=["malware"], index=index)
    assert [n.name for n in by_type.nodes] == ["LockBit"]
    assert by_type.type_counts["THREAT_ACTOR"] == 1  # counts ignore the type filter (legend)

    searched = explore(query="cve-2024", index=index)
    assert searched.nodes[0].name == "CVE-2024-3400" and searched.nodes[0].matched
    assert {n.name for n in searched.nodes} == {"CVE-2024-3400", "Volt Typhoon"}  # + 1-hop neighbour
    assert not next(n for n in searched.nodes if n.name == "Volt Typhoon").matched

    limited = explore(limit=10, index=index)
    assert limited.truncated is False and limited.total_nodes == 3

    focused = explore(focus="ent-cve", index=index)
    assert {n.id for n in focused.nodes} == {"ent-cve", "ent-volt"}
    assert next(n for n in focused.nodes if n.id == "ent-cve").matched
    with pytest.raises(NotFoundException):
        explore(focus="ent-missing", index=index)

    detail = entity_detail("ent-volt", index=index)
    assert detail.neighbours[0].name == "CVE-2024-3400"
    assert detail.chunks[0].document_id == "volt" and "Volt Typhoon" in detail.chunks[0].excerpt
    with pytest.raises(NotFoundException):
        entity_detail("ent-missing", index=index)


# --------------------------------------------------------------------------- ask the graph (live trace)
def test_retrieval_reports_how_items_were_found():
    index = _build_index()
    result = retrieve("Which actor exploits CVE-2024-3400?", mode="mix", top_k=2, index=index)
    by_id = {e["id"]: e for e in result.entities}
    assert by_id["ent-cve"]["match"] == "exact"
    assert "CVE-2024-3400" in result.low_level_keywords
    rel = next(r for r in result.relations if r["id"] == "rel-1")
    assert (rel["src_id"], rel["tgt_id"]) == ("ent-cve", "ent-volt")
    assert rel["via"] in ("neighbour", "semantic")
    assert "exploits" in result.high_level_keywords
    volt_chunk = next(c for c in result.chunks if c["document_id"] == "volt")
    assert "ent-cve" in volt_chunk["entity_ids"]


async def _collect(query, monkeypatch, runtime=None, stream=None):
    import app.llm.runtime as runtime_mod
    from app.knowledge import graph_ask
    from app.llm.runtime import OFFLINE_RUNTIME, reset_circuit_breaker

    reset_circuit_breaker()

    async def fake_resolve(force_refresh=False):
        return runtime or OFFLINE_RUNTIME

    monkeypatch.setattr(runtime_mod, "resolve_runtime_config", fake_resolve)
    if stream is not None:
        monkeypatch.setattr(runtime_mod, "stream_complete", stream)
    return [e async for e in graph_ask.ask_stream(query, "mix", index=_build_index())]


@pytest.mark.asyncio
async def test_graph_ask_streams_trace_then_offline_answer(monkeypatch):
    events = await _collect("Which actor exploits CVE-2024-3400?", monkeypatch)
    types = [e["type"] for e in events]
    assert types[:6] == ["start", "keywords", "entities", "relations", "subgraph", "chunks"]
    assert types[-3:] == ["answer_delta", "answer_done", "done"] and "answer_start" in types
    ev = {e["type"]: e for e in events}
    assert ev["start"]["model"] == "sentrix-heuristic-v1"
    sub = ev["subgraph"]
    ids = {n["id"] for n in sub["nodes"]}
    assert {"ent-cve", "ent-volt"} <= ids
    assert all(e["source"] in ids and e["target"] in ids for e in sub["edges"])
    assert next(n for n in sub["nodes"] if n["id"] == "ent-cve")["matched"] is True
    assert ev["chunks"]["items"][0]["n"] == 1
    answer = ev["answer_delta"]["text"]
    assert "CVE-2024-3400" in answer and "[1]" in answer
    assert ev["answer_done"]["fallback"] is True and ev["answer_done"]["citations"][0]["n"] == 1


@pytest.mark.asyncio
async def test_graph_ask_streams_llm_tokens(monkeypatch):
    seen = {}

    async def fake_stream(runtime, messages, **kwargs):
        seen["prompt"] = messages[1]["content"]
        for token in ["Volt Typhoon ", "exploits ", "CVE-2024-3400 [1]."]:
            yield token

    events = await _collect("Which actor exploits CVE-2024-3400?", monkeypatch, runtime=_Runtime(), stream=fake_stream)
    deltas = [e["text"] for e in events if e["type"] == "answer_delta"]
    assert "".join(deltas) == "Volt Typhoon exploits CVE-2024-3400 [1]."
    done = next(e for e in events if e["type"] == "answer_done")
    assert done["model"] == "openrouter/test/model" and done["fallback"] is False
    assert "[1] Volt Typhoon" in seen["prompt"] and "Relationships:" in seen["prompt"]


@pytest.mark.asyncio
async def test_graph_ask_falls_back_when_the_llm_fails(monkeypatch):
    from app.llm.runtime import LLMCallError

    async def failing_stream(runtime, messages, **kwargs):
        raise LLMCallError("unreachable", "UNREACHABLE")
        yield ""  # pragma: no cover - makes this an async generator

    events = await _collect("LockBit containment", monkeypatch, runtime=_Runtime(), stream=failing_stream)
    done = next(e for e in events if e["type"] == "answer_done")
    assert done["fallback"] is True and done["model"] == "sentrix-heuristic-v1"
    assert "LockBit" in "".join(e["text"] for e in events if e["type"] == "answer_delta")


@pytest.mark.asyncio
async def test_stream_complete_drops_reasoning_blocks(monkeypatch):
    import app.llm.runtime as runtime_mod

    class _Delta:
        def __init__(self, text):
            self.choices = [type("C", (), {"delta": type("D", (), {"content": text})()})()]

    async def fake_acompletion(**kwargs):
        assert kwargs["stream"] is True

        async def gen():
            for t in ["Hel", "lo <thi", "nk>secret", " plan</th", "ink> world"]:
                yield _Delta(t)
        return gen()

    monkeypatch.setattr(runtime_mod.litellm, "acompletion", fake_acompletion)
    runtime = runtime_mod.LLMRuntimeConfig(provider="openrouter", model="x/y", api_key="k")
    out = "".join([t async for t in runtime_mod.stream_complete(runtime, [{"role": "user", "content": "q"}])])
    assert out == "Hello  world"


def _stream_part(content=None, reasoning=None, finish=None):
    delta = type("D", (), {"content": content, "reasoning_content": reasoning})()
    return type("P", (), {"choices": [type("C", (), {"delta": delta, "finish_reason": finish})()]})()


@pytest.mark.asyncio
async def test_stream_complete_reports_reasoning_and_flags_exhausted_budget(monkeypatch):
    import app.llm.runtime as runtime_mod

    parts = []

    async def fake_acompletion(**kwargs):
        async def gen():
            for p in parts:
                yield p
        return gen()

    monkeypatch.setattr(runtime_mod.litellm, "acompletion", fake_acompletion)
    runtime = runtime_mod.LLMRuntimeConfig(provider="openrouter", model="x/y", api_key="k")
    msgs = [{"role": "user", "content": "q"}]

    # Reasoning arrives in reasoning_content first, then the answer: progress, then text only.
    parts[:] = [_stream_part(reasoning="r" * 450), _stream_part(reasoning="r" * 450),
                _stream_part(content="Answer."), _stream_part(finish="stop")]
    items = [i async for i in runtime_mod.stream_complete(runtime, msgs, report_reasoning=True)]
    progress = [i for i in items if isinstance(i, runtime_mod.ReasoningProgress)]
    assert [p.chars for p in progress] == [450, 900]
    assert "".join(i for i in items if isinstance(i, str)) == "Answer."
    # Without report_reasoning, only text.
    assert [i async for i in runtime_mod.stream_complete(runtime, msgs)] == ["Answer."]

    # Reasoning effort is forwarded to OpenRouter only.
    seen = {}

    async def capture(**kwargs):
        seen.update(kwargs)
        return await fake_acompletion(**kwargs)

    monkeypatch.setattr(runtime_mod.litellm, "acompletion", capture)
    _ = [i async for i in runtime_mod.stream_complete(runtime, msgs, reasoning_effort="low")]
    assert seen["extra_body"] == {"reasoning": {"effort": "low"}}
    seen.clear()
    groq = runtime_mod.LLMRuntimeConfig(provider="groq", model="openai/gpt-oss-20b", api_key="k")
    _ = [i async for i in runtime_mod.stream_complete(groq, msgs, reasoning_effort="low")]
    assert "extra_body" not in seen
    monkeypatch.setattr(runtime_mod.litellm, "acompletion", fake_acompletion)

    # The whole budget spent on reasoning: an error the caller can fall back from.
    parts[:] = [_stream_part(reasoning="r" * 900), _stream_part(finish="length")]
    with pytest.raises(runtime_mod.LLMCallError) as err:
        _ = [i async for i in runtime_mod.stream_complete(runtime, msgs)]
    assert err.value.kind == "EMPTY_RESPONSE"
    assert "reasoning" in str(err.value)


@pytest.mark.asyncio
async def test_graph_ask_streams_thinking_progress(monkeypatch):
    import app.llm.runtime as runtime_mod

    async def fake_stream(runtime, messages, **kwargs):
        assert kwargs.get("report_reasoning") is True
        yield runtime_mod.ReasoningProgress(400)
        yield "Grounded answer [1]."

    events = await _collect("LockBit containment", monkeypatch, runtime=_Runtime(), stream=fake_stream)
    types = [e["type"] for e in events]
    assert types.index("answer_thinking") < types.index("answer_delta")
    done = next(e for e in events if e["type"] == "answer_done")
    assert done["fallback"] is False


@pytest.mark.asyncio
async def test_graph_ask_retries_transient_failure_then_explains_fallback(monkeypatch):
    import app.knowledge.graph_ask as graph_ask
    import app.llm.runtime as runtime_mod
    from app.llm.runtime import LLMCallError

    monkeypatch.setattr(graph_ask, "RETRY_DELAY_SECONDS", 0)
    calls = {"n": 0}

    async def flaky(runtime, messages, **kwargs):
        calls["n"] += 1
        if calls["n"] == 1:
            raise LLMCallError("429", "RATE_LIMITED")
        yield "Recovered answer [1]."

    events = await _collect("LockBit containment", monkeypatch, runtime=_Runtime(), stream=flaky)
    assert [e["type"] for e in events].count("answer_retry") == 1
    done = next(e for e in events if e["type"] == "answer_done")
    assert done["fallback"] is False and done["fallback_reason"] is None

    async def timeout(runtime, messages, **kwargs):
        raise LLMCallError("slow", "TIMEOUT")
        yield ""  # pragma: no cover

    events = await _collect("LockBit containment", monkeypatch, runtime=_Runtime(), stream=timeout)
    done = next(e for e in events if e["type"] == "answer_done")
    assert done["fallback"] is True and "did not respond in time" in done["fallback_reason"]
    text = "".join(e["text"] for e in events if e["type"] == "answer_delta")
    assert "openrouter/test/model did not respond in time" in text and "no LLM configured" not in text
    assert "answer_retry" not in [e["type"] for e in events]  # timeouts are not retried

    # The breaker is now open: the next question says why instead of calling the model again.
    async def must_not_run(runtime, messages, **kwargs):
        raise AssertionError("breaker should skip the call")
        yield ""  # pragma: no cover

    from app.knowledge import graph_ask as ga
    monkeypatch.setattr(runtime_mod, "stream_complete", must_not_run)
    events = [e async for e in ga.ask_stream("LockBit containment", "mix", index=_build_index())]
    done = next(e for e in events if e["type"] == "answer_done")
    assert "skipped for another" in done["fallback_reason"]
    runtime_mod.reset_circuit_breaker()
