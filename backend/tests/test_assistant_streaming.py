"""Streaming answers, the answer format and the semantic answer cache of the SOC Assistant."""
import numpy as np
import pytest

from app.assistant import blocks, cache
from app.assistant.service import _assemble, _ProseSplitter, _typewrite


def test_split_answer_separates_text_from_blocks():
    prose, payload = blocks.split_answer(
        'Contain **INC-2026-4096** first: CRITICAL SQLi, 11 events.\n\n@@BLOCKS@@\n'
        '```json\n{"blocks": [{"type": "evidence", "incident": "INC-2026-4096"}], "follow_ups": ["Why?"]}\n```')
    assert prose == "Contain **INC-2026-4096** first: CRITICAL SQLi, 11 events."
    assert payload["blocks"][0]["type"] == "evidence" and payload["follow_ups"] == ["Why?"]
    # a JSON-only answer (older prompt / stubborn model) and prose followed by JSON without the marker
    assert blocks.split_answer('{"blocks": [{"type": "text", "markdown": "hi"}]}') == ("", {"blocks": [{"type": "text", "markdown": "hi"}]})
    prose, payload = blocks.split_answer('Short answer.\n{"blocks": [], "follow_ups": ["a"]}')
    assert prose == "Short answer." and payload == {"blocks": [], "follow_ups": ["a"]}
    assert blocks.split_answer("Just text.") == ("Just text.", None)


def test_prose_splitter_never_leaks_the_marker_or_json():
    s = _ProseSplitter()
    parts = ["Block 198.51", ".100.7 now.", "\n@@BL", "OCKS@@\n{\"blo", "cks\": []}"]
    shown = "".join(s.feed(p) for p in parts) + s.flush()
    assert shown == "Block 198.51.100.7 now.\n" and "@@" not in shown
    j = _ProseSplitter()
    assert "".join(j.feed(p) for p in ['  {"blocks": [', '{"type":"text","markdown":"x"}]}']) + j.flush() == ""
    assert j.mode == "json" and blocks.split_answer(j.raw)[1]["blocks"][0]["markdown"] == "x"


def test_assemble_puts_the_streamed_text_first_and_drops_duplicate_text():
    out = _assemble("The answer.", {"blocks": [{"type": "text", "markdown": "The answer, again."},
                                               {"type": "incidents", "filter": {"limit": 3}}]})
    assert [b["type"] for b in out] == ["text", "incidents"] and out[0]["markdown"] == "The answer."


@pytest.mark.asyncio
async def test_typewrite_streams_existing_text_in_order():
    text = "One two three four five six seven."
    chunks = [c async for c in _typewrite(text)]
    assert len(chunks) > 1 and "".join(chunks) == text
    assert [c async for c in _typewrite(text, pace=False)] == [text]


def test_signature_separates_questions_that_embed_alike():
    same = [("What were the latest detected incidents?", "show me the most recent incidents"),
            ("How do I contain the latest incident?", "what are the containment steps for the latest incident"),
            ("Which attacks has SENTRIX learned?", "what threats has sentrix learnt")]
    for a, b in same:
        assert cache.signature(a) == cache.signature(b), (a, b)
    different = [("how to contain sql injection", "how to detect sql injection"),
                 ("show critical incidents", "show high incidents"),
                 ("incidents in the last 24 hours", "incidents in the last 7 days"),
                 ("how many incidents today", "how many incidents yesterday"),
                 ("how to contain sql injection", "how to contain xss"),
                 ("evidence for INC-2026-1111", "evidence for INC-2026-2222"),
                 ("incidents from 198.51.100.7", "incidents not from 198.51.100.7")]
    for a, b in different:
        assert cache.signature(a) != cache.signature(b), (a, b)


def test_only_self_contained_questions_are_cached():
    assert cache.eligible("What were the latest detected incidents?", has_history=True)
    assert not cache.eligible("block it", has_history=True)
    assert not cache.eligible("what about the second one?", has_history=True)
    assert cache.eligible("what about sql injection?", has_history=False)
    assert not cache.eligible("Last 7 days", has_history=False, answers={"range": "7d"}, reply_to="m1")
    assert cache.is_live("show the latest incidents") and not cache.is_live("What is credential stuffing?")


@pytest.mark.asyncio
async def test_cache_returns_answers_for_the_same_meaning_and_state_only(monkeypatch):
    vectors = {"what were the latest detected incidents": [1.0, 0.0, 0.0],
               "show me the most recent incidents": [0.95, 0.312, 0.0],
               "how do i reset a password": [0.0, 0.0, 1.0]}

    def fake_embed(text):
        v = np.array(vectors[text], dtype=np.float32)
        return v / np.linalg.norm(v), True
    monkeypatch.setattr(cache, "_embed", fake_embed)
    monkeypatch.setattr(cache, "_redis_down_until", float("inf"))  # in-process store
    await cache.clear()

    answer = {"prose": "Latest: INC-2026-1111.", "payload": {"blocks": [{"type": "incidents", "filter": {"limit": 5}}]},
              "model": "openai/gpt-x", "citations": []}
    await cache.store("What were the latest detected incidents?", "fp1", answer, live=True)
    hit = await cache.lookup("Show me the most recent incidents", "fp1")
    assert hit and hit["prose"] == answer["prose"] and hit["similarity"] >= cache.NEURAL_THRESHOLD
    assert hit["cached_question"] == "What were the latest detected incidents?"
    assert await cache.lookup("Show me the most recent incidents", "fp2") is None  # SOC state changed
    assert await cache.lookup("How do I reset a password?", "fp1") is None  # different meaning
    await cache.clear()


def test_splitter_drops_an_evidence_section_the_model_wrote_anyway():
    s = _ProseSplitter()
    parts = ["Contain INC-2026-4096 first.\n", "- Block 192.0.2.18\n\n**Evi", "dence (INC-2026-4096)**\n", "- GET /api?id=1' OR '1'='1\n"]
    shown = "".join(s.feed(p) for p in parts) + s.flush()
    assert shown.strip() == "Contain INC-2026-4096 first.\n- Block 192.0.2.18" and s.cut_evidence
    t = _ProseSplitter()  # "Even so" is not an evidence heading
    shown = "".join(t.feed(p) for p in ["Line one.\nEven", " so, block it.\n"]) + t.flush()
    assert shown == "Line one.\nEven so, block it.\n" and not t.cut_evidence
    u = _ProseSplitter()  # a sentence that starts with "Evidence" is kept
    shown = "".join(u.feed(p) for p in ["Contain it.\nEvidence shows 11 requests from one IP.\n", "Done."]) + u.flush()
    assert "Evidence shows 11 requests" in shown and not u.cut_evidence
    v = _ProseSplitter()
    shown = "".join(v.feed(p) for p in ["Contain it.\nEvidence:\n- GET /x\n"]) + v.flush()
    assert shown.strip() == "Contain it." and v.cut_evidence


def test_lead_sentence_when_the_model_returned_only_blocks():
    from app.assistant.service import _lead_for

    rows = [{"id": "INC-2026-4096", "severity": "CRITICAL", "threat": "SQL injection", "title": "t",
             "last_seen": "2026-12-15T12:23:21+00:00"}]
    assert _lead_for([{"type": "incidents", "rows": rows}], {}) == \
        "1 incident match. Latest: **INC-2026-4096**, CRITICAL SQL injection, last seen **2026-12-15 12:23 UTC**."
    assert _assemble("### Steps\nDo it.", None)[0]["markdown"] == "**Steps**\nDo it."


def test_incident_bullets_are_dropped_when_the_table_shows_them():
    prose = ("**Latest NEW incidents (last 24h):**\n- **INC-2026-4096** CRITICAL SQLi from 192.0.2.18\n"
             "- **INC-2026-1644** MEDIUM settings change")
    out = _assemble(prose, {"blocks": [{"type": "incidents", "filter": {"limit": 5}}]})
    assert [b["type"] for b in out] == ["incidents"]  # the lead sentence is written from the rows
    kept = _assemble("Two SQLi sources are active.\n- INC-2026-4096 first", {"blocks": [{"type": "incidents", "filter": {}}]})
    assert kept[0]["markdown"] == "Two SQLi sources are active."
