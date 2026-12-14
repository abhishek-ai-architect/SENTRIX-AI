"""Document readers: PDF (pypdf), Word .docx (python-docx), plain text / Markdown.

Every reader returns normalized UTF-8 text in a light Markdown form (``#`` headings,
``|`` table rows) so the chunker can split on real document structure.
"""
from __future__ import annotations

import io
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass, field
from typing import List, Optional


class DocumentParseError(ValueError):
    """Raised when an upload cannot be turned into usable text."""


@dataclass
class ParsedDocument:
    text: str
    source_type: str  # PDF | DOCX | TXT | MARKDOWN | TEXT
    mime_type: str
    page_count: Optional[int] = None
    warnings: List[str] = field(default_factory=list)


SUPPORTED_EXTENSIONS = {
    ".pdf": "PDF",
    ".docx": "DOCX",
    ".txt": "TXT",
    ".text": "TXT",
    ".log": "TXT",
    ".md": "MARKDOWN",
    ".markdown": "MARKDOWN",
}
_MIME_BY_TYPE = {
    "PDF": "application/pdf",
    "DOCX": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "TXT": "text/plain",
    "MARKDOWN": "text/markdown",
    "TEXT": "text/plain",
}

_CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_LIGATURES = {"ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl"}


def normalize_text(text: str) -> str:
    """Unicode-normalize, strip control chars, unify newlines and collapse blank runs."""
    text = unicodedata.normalize("NFKC", text)
    for lig, rep in _LIGATURES.items():
        text = text.replace(lig, rep)
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace(" ", " ")
    text = text.replace("​", "").replace("﻿", "")
    text = _CONTROL_CHARS.sub("", text)
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"[ \t]{2,}", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def detect_source_type(filename: str) -> str:
    name = (filename or "").lower()
    for ext, kind in SUPPORTED_EXTENSIONS.items():
        if name.endswith(ext):
            return kind
    if name.endswith(".doc"):
        raise DocumentParseError(
            "Legacy .doc files are not supported. Save the file as .docx or PDF and upload again."
        )
    raise DocumentParseError(
        "Unsupported file type. Upload a PDF, Word (.docx), .txt or .md document."
    )


def parse_upload(filename: str, data: bytes) -> ParsedDocument:
    """Dispatch on extension, verify magic bytes, and extract text."""
    if not data:
        raise DocumentParseError("The uploaded file is empty.")
    kind = detect_source_type(filename)
    if kind == "PDF":
        if not data.lstrip()[:5].startswith(b"%PDF"):
            raise DocumentParseError("File does not look like a valid PDF (missing %PDF header).")
        parsed = _parse_pdf(data)
    elif kind == "DOCX":
        if not data.startswith(b"PK"):
            raise DocumentParseError("File does not look like a valid .docx (not a ZIP container).")
        parsed = _parse_docx(data)
    else:
        parsed = ParsedDocument(text=_decode_text(data), source_type=kind, mime_type=_MIME_BY_TYPE[kind])
    parsed.text = normalize_text(parsed.text)
    if len(parsed.text) < 20:
        raise DocumentParseError(
            "No readable text could be extracted. Scanned/image-only PDFs need OCR before upload."
        )
    return parsed


def parse_pasted_text(text: str) -> ParsedDocument:
    cleaned = normalize_text(text or "")
    if len(cleaned) < 20:
        raise DocumentParseError("Pasted text is too short to index (minimum 20 characters).")
    return ParsedDocument(text=cleaned, source_type="TEXT", mime_type="text/plain")


# --------------------------------------------------------------------------- text
def _decode_text(data: bytes) -> str:
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return data.decode("utf-16")
    for encoding in ("utf-8-sig", "cp1252"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    return data.decode("latin-1", errors="replace")


# --------------------------------------------------------------------------- pdf
def _parse_pdf(data: bytes) -> ParsedDocument:
    try:
        from pypdf import PdfReader
        from pypdf.errors import PdfReadError
    except ImportError as exc:  # pragma: no cover - dependency is pinned
        raise DocumentParseError("PDF support is not installed on the server.") from exc

    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            try:
                reader.decrypt("")
            except Exception as exc:
                raise DocumentParseError("Password-protected PDFs cannot be indexed.") from exc
        pages: List[str] = []
        for page in reader.pages:
            try:
                pages.append(page.extract_text() or "")
            except Exception:
                pages.append("")
    except DocumentParseError:
        raise
    except (PdfReadError, Exception) as exc:
        raise DocumentParseError(f"Could not read PDF: {exc.__class__.__name__}") from exc

    warnings: List[str] = []
    empty = sum(1 for p in pages if not p.strip())
    if pages and empty:
        warnings.append(f"{empty} of {len(pages)} pages had no extractable text (images/scans).")
    text = _clean_pdf_pages(pages)
    return ParsedDocument(
        text=text, source_type="PDF", mime_type=_MIME_BY_TYPE["PDF"],
        page_count=len(pages), warnings=warnings,
    )


_PAGE_NUMBER = re.compile(r"^\s*(page\s*)?\d{1,4}(\s*(of|/)\s*\d{1,4})?\s*$", re.IGNORECASE)


def _clean_pdf_pages(pages: List[str]) -> str:
    """Remove running headers/footers and page numbers, repair hyphenated line breaks."""
    split_pages = [[ln.strip() for ln in p.split("\n")] for p in pages]
    # Lines that repeat at the top/bottom of most pages are running headers/footers.
    edge_counter: Counter = Counter()
    for lines in split_pages:
        non_empty = [ln for ln in lines if ln]
        for ln in set(non_empty[:2] + non_empty[-2:]):
            if len(ln) < 120:
                edge_counter[ln] += 1
    threshold = max(3, int(len(split_pages) * 0.6))
    boilerplate = {ln for ln, n in edge_counter.items() if n >= threshold}

    cleaned_pages = []
    for lines in split_pages:
        kept = [ln for ln in lines if ln not in boilerplate and not _PAGE_NUMBER.match(ln)]
        cleaned_pages.append("\n".join(kept))
    text = "\n\n".join(p for p in cleaned_pages if p.strip())
    # "exfil-\ntration" -> "exfiltration"
    text = re.sub(r"(\w)-\n(\w)", r"\1\2", text)
    return "\n\n".join(_reflow_paragraph(p) for p in text.split("\n\n"))


_LIST_ITEM = re.compile(r"^\s*([-•*▪●]|\d{1,3}[.)]|[a-z][.)])\s+")


def _reflow_paragraph(paragraph: str) -> str:
    """Join hard-wrapped PDF lines; keep headings, list items and sentence ends on own lines."""
    lines = [ln for ln in paragraph.split("\n") if ln.strip()]
    if not lines:
        return ""
    out = lines[0]
    for prev, line in zip(lines, lines[1:]):
        prev_s = prev.rstrip()
        keep_break = (
            prev_s.endswith((".", ":", ";", "!", "?"))
            or _LIST_ITEM.match(line) is not None
            or (len(prev_s) < 50 and not prev_s.endswith(","))  # short line: heading/label
        )
        out += ("\n" if keep_break else " ") + line.strip()
    return out


# --------------------------------------------------------------------------- docx
def _parse_docx(data: bytes) -> ParsedDocument:
    try:
        import docx  # python-docx
        from docx.table import Table
        from docx.text.paragraph import Paragraph
    except ImportError as exc:  # pragma: no cover
        raise DocumentParseError("Word document support is not installed on the server.") from exc

    try:
        document = docx.Document(io.BytesIO(data))
    except Exception as exc:
        raise DocumentParseError(f"Could not read Word document: {exc.__class__.__name__}") from exc

    blocks: List[str] = []
    body = document.element.body
    for child in body.iterchildren():
        tag = child.tag.rsplit("}", 1)[-1]
        if tag == "p":
            para = Paragraph(child, document)
            text = para.text.strip()
            if not text:
                continue
            style = (para.style.name if para.style is not None else "") or ""
            level = _heading_level(style)
            if level:
                blocks.append(f"{'#' * level} {text}")
            elif style.lower().startswith("list") or style.lower().startswith("bullet"):
                blocks.append(f"- {text}")
            else:
                blocks.append(text)
        elif tag == "tbl":
            table = Table(child, document)
            rows = []
            for row in table.rows:
                cells = []
                for cell in row.cells:
                    value = " ".join(cell.text.split())
                    if not cells or cells[-1] != value:  # merged cells repeat their text
                        cells.append(value)
                if any(cells):
                    rows.append("| " + " | ".join(cells) + " |")
            if rows:
                blocks.append("\n".join(rows))
    return ParsedDocument(text="\n\n".join(blocks), source_type="DOCX", mime_type=_MIME_BY_TYPE["DOCX"])


def _heading_level(style_name: str) -> int:
    name = style_name.lower()
    if name == "title":
        return 1
    match = re.match(r"heading\s*(\d)", name)
    if match:
        return min(int(match.group(1)), 6)
    return 0
