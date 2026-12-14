"""Token counting shared by the chunker and the pipeline (tiktoken cl100k_base).

The encoding file is baked into the Docker image (TIKTOKEN_CACHE_DIR) so counting works
offline.  If tiktoken is unavailable we fall back to a ~4 chars/token estimate.
"""
from __future__ import annotations

import logging
import re
from functools import lru_cache
from typing import List

logger = logging.getLogger("sentrix.rag.tokenizer")
_WORDISH = re.compile(r"\w+|[^\w\s]", re.UNICODE)


@lru_cache(maxsize=1)
def _encoding():
    try:
        import tiktoken

        return tiktoken.get_encoding("cl100k_base")
    except Exception as exc:  # pragma: no cover - depends on environment
        logger.warning("tiktoken unavailable (%s); using approximate token counts", exc)
        return None


def count_tokens(text: str) -> int:
    if not text:
        return 0
    enc = _encoding()
    if enc is not None:
        return len(enc.encode(text, disallowed_special=()))
    return max(1, int(len(_WORDISH.findall(text)) * 0.75))


def tail_tokens(text: str, n_tokens: int) -> str:
    """Return roughly the last ``n_tokens`` tokens of ``text`` (used for overlap)."""
    if n_tokens <= 0 or not text:
        return ""
    enc = _encoding()
    if enc is not None:
        ids: List[int] = enc.encode(text, disallowed_special=())
        return enc.decode(ids[-n_tokens:]) if len(ids) > n_tokens else text
    approx_chars = n_tokens * 4
    return text[-approx_chars:]
