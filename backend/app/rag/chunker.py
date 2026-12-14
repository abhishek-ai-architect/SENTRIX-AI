"""Structure-aware, token-bounded chunking with sentence-aligned overlap.

Strategy (LightRAG chunks by token windows; we keep its token budget/overlap semantics but
respect document structure so no sentence or table row is cut in half):

1. Split into sections on Markdown headings, tracking the heading path ("A > B").
2. Break each section into paragraphs; paragraphs over budget into sentences; sentences
   over budget into hard token windows (last resort, e.g. huge log lines).
3. Greedily pack units up to ``chunk_tokens``.  Small adjacent sections are packed
   together (their headings stay inline) instead of producing tiny fragments.
4. Each new chunk inside the same section starts with the trailing *whole sentences*
   of the previous chunk, up to ``overlap_tokens``, so context carries across boundaries
   without duplicating large spans.
"""
from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass
from typing import List, Optional, Tuple

from app.rag.tokenizer import count_tokens

_HEADING = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$")
_ABBREVIATIONS = (
    "e.g", "i.e", "etc", "vs", "cf", "fig", "no", "mr", "mrs", "dr", "inc", "ltd", "approx",
    "u.s", "dept", "ver", "al",
)
# Split after ., !, ? (optionally followed by a closing quote/bracket) when the next
# sentence starts with an uppercase letter, digit, quote or bracket.
_SENTENCE_BOUNDARY = re.compile(r"(?<=[.!?])[\"')\]]?\s+(?=[A-Z0-9\"'(\[])")


@dataclass
class Chunk:
    order: int
    content: str
    tokens: int
    heading: Optional[str]

    def chunk_id(self, document_id: str) -> str:
        digest = hashlib.md5(f"{document_id}:{self.order}:{self.content}".encode("utf-8")).hexdigest()
        return f"chunk-{digest}"


@dataclass
class _Section:
    heading_path: Optional[str]
    heading_line: Optional[str]
    paragraphs: List[str]


def split_sentences(text: str) -> List[str]:
    parts = _SENTENCE_BOUNDARY.split(text.strip())
    sentences: List[str] = []
    for part in parts:
        last_word = sentences[-1].rsplit(None, 1)[-1].lower().rstrip(".") if sentences else ""
        if last_word in _ABBREVIATIONS:  # "e.g. Mimikatz" is not a sentence break
            sentences[-1] = f"{sentences[-1]} {part}"
        else:
            sentences.append(part)
    return [s.strip() for s in sentences if s.strip()]


def _sections(text: str) -> List[_Section]:
    sections: List[_Section] = []
    stack: List[Tuple[int, str]] = []
    current = _Section(heading_path=None, heading_line=None, paragraphs=[])
    for block in re.split(r"\n\s*\n", text):
        block = block.strip()
        if not block:
            continue
        lines = block.split("\n")
        match = _HEADING.match(lines[0])
        if match:
            if current.paragraphs or current.heading_line:
                sections.append(current)
            level, title = len(match.group(1)), match.group(2).strip()
            while stack and stack[-1][0] >= level:
                stack.pop()
            stack.append((level, title))
            current = _Section(
                heading_path=" > ".join(t for _, t in stack)[:255],
                heading_line=lines[0].strip(),
                paragraphs=[],
            )
            rest = "\n".join(lines[1:]).strip()
            if rest:
                current.paragraphs.append(rest)
        else:
            current.paragraphs.append(block)
    if current.paragraphs or current.heading_line:
        sections.append(current)
    return sections


def _hard_split(text: str, max_tokens: int) -> List[str]:
    """Token-window split for a single oversized sentence (no natural boundary)."""
    words = text.split(" ")
    pieces, buf = [], []
    for word in words:
        candidate = " ".join(buf + [word])
        if buf and count_tokens(candidate) > max_tokens:
            pieces.append(" ".join(buf))
            buf = [word]
        else:
            buf.append(word)
    if buf:
        pieces.append(" ".join(buf))
    return pieces


def _units(paragraph: str, max_tokens: int) -> List[str]:
    """A paragraph as packable units, each guaranteed to fit within ``max_tokens``."""
    if count_tokens(paragraph) <= max_tokens:
        return [paragraph]
    # Tables / lists: split by line first so rows are never cut.
    lines = paragraph.split("\n")
    if len(lines) > 1:
        out: List[str] = []
        for line in lines:
            out.extend(_units(line, max_tokens))
        return out
    out = []
    for sentence in split_sentences(paragraph):
        if count_tokens(sentence) <= max_tokens:
            out.append(sentence)
        else:
            out.extend(_hard_split(sentence, max_tokens))
    return out


def _overlap_tail(text: str, overlap_tokens: int) -> str:
    """Trailing whole sentences of ``text`` totalling at most ``overlap_tokens``."""
    if overlap_tokens <= 0:
        return ""
    tail: List[str] = []
    used = 0
    for sentence in reversed(split_sentences(text.replace("\n", " "))):
        t = count_tokens(sentence)
        if used + t > overlap_tokens:
            break
        tail.insert(0, sentence)
        used += t
    return " ".join(tail)


def chunk_text(
    text: str,
    chunk_tokens: int = 800,
    overlap_tokens: int = 120,
) -> List[Chunk]:
    if chunk_tokens < 64:
        raise ValueError("chunk_tokens must be >= 64")
    overlap_tokens = max(0, min(overlap_tokens, chunk_tokens // 3))
    chunks: List[Chunk] = []
    buf: List[str] = []
    buf_tokens = 0
    buf_heading: Optional[str] = None

    def flush() -> str:
        nonlocal buf, buf_tokens
        content = "\n\n".join(buf).strip()
        if content:
            chunks.append(Chunk(order=len(chunks), content=content,
                                tokens=count_tokens(content), heading=buf_heading))
        buf, buf_tokens = [], 0
        return content

    for section in _sections(text):
        units: List[str] = []
        if section.heading_line:
            units.append(section.heading_line)
        for paragraph in section.paragraphs:
            units.extend(_units(paragraph, chunk_tokens - overlap_tokens))

        # +1 per unit for the "\n\n" separator added when units are joined.
        section_tokens = sum(count_tokens(u) + 1 for u in units)
        # A new section that does not fit in the current chunk starts a fresh chunk
        # (no cross-section overlap; the heading line carries the context instead).
        if buf and buf_tokens + section_tokens > chunk_tokens:
            flush()
        if not buf:
            buf_heading = section.heading_path

        for unit in units:
            unit_tokens = count_tokens(unit) + (1 if buf else 0)
            if buf and buf_tokens + unit_tokens > chunk_tokens:
                previous = flush()
                overlap = _overlap_tail(previous, overlap_tokens)
                buf_heading = section.heading_path
                if overlap and overlap != unit:
                    buf.append(overlap)
                    buf_tokens = count_tokens(overlap)
            buf.append(unit)
            buf_tokens += unit_tokens
    flush()
    return chunks


def embedding_text(title: str, chunk: Chunk) -> str:
    """Contextual header prepended before embedding (title + section path)."""
    header = title.strip()
    if chunk.heading and chunk.heading.lower() not in header.lower():
        header = f"{header} — {chunk.heading}"
    return f"{header}\n\n{chunk.content}"
