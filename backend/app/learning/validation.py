"""Validate drafted detections before they go live (detection-as-code style).

Every machine-matched pattern must:

* compile, stay short, and avoid nested quantifiers (catastrophic backtracking);
* not match the empty string (a SIGNATURE or IOC that matches everything is useless);
* stay quiet on a replay of known-good traffic: more than ``MAX_BASELINE_FP_RATE`` matches on
  benign requests means the pattern would bury analysts in false positives.

THRESHOLD selectors are exempt from the baseline test: they are meant to select broad
traffic (all 401s, all requests) and only alert on volume per source.
"""
from __future__ import annotations

import re
import time
from dataclasses import dataclass
from functools import lru_cache
from typing import Dict, List, Optional, Tuple

from app.learning.extractor import PatternDraft
from app.learning.normalize import FIELDS, record_fields

MAX_PATTERN_LENGTH = 300
MAX_BASELINE_FP_RATE = 0.005
BASELINE_SIZE = 600
_NESTED_QUANTIFIER = re.compile(r"\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*[+*{]")


@dataclass
class ValidationResult:
    ok: bool
    reason: str = ""
    baseline_matches: int = 0


@lru_cache(maxsize=1)
def benign_baseline() -> Tuple[Dict[str, str], ...]:
    """Known-good traffic replay: the simulator's baseline shoppers, fixed seed."""
    from app.weblogs.generator import WebTrafficGenerator

    gen = WebTrafficGenerator(seed=20261214)
    return tuple(record_fields(gen.baseline()) for _ in range(BASELINE_SIZE))


def compile_pattern(pattern: str) -> Optional[re.Pattern]:
    try:
        return re.compile(pattern, re.IGNORECASE)
    except re.error:
        return None


def validate(draft: PatternDraft, baseline: Optional[List[Dict[str, str]]] = None) -> ValidationResult:
    if draft.kind == "WATCH":
        return ValidationResult(ok=bool(draft.pattern.strip()), reason="" if draft.pattern.strip() else "empty")
    if draft.match_field not in FIELDS:
        return ValidationResult(False, f"unknown field {draft.match_field}")
    if draft.kind == "IOC":
        value = draft.pattern.strip().lower()
        if len(value) < 4 or len(value) > MAX_PATTERN_LENGTH:
            return ValidationResult(False, "indicator length out of range")
        corpus = baseline if baseline is not None else benign_baseline()
        hits = sum(1 for rec in corpus if value in rec["any"])
        if hits:
            return ValidationResult(False, f"indicator appears in {hits} known-good requests", hits)
        return ValidationResult(True)

    if len(draft.pattern) > MAX_PATTERN_LENGTH:
        return ValidationResult(False, "pattern too long")
    if _NESTED_QUANTIFIER.search(draft.pattern):
        return ValidationResult(False, "nested quantifier (catastrophic backtracking risk)")
    compiled = compile_pattern(draft.pattern)
    if compiled is None:
        return ValidationResult(False, "invalid regular expression")
    if draft.kind == "THRESHOLD":
        if not draft.threshold_count or not draft.threshold_window_seconds:
            return ValidationResult(False, "threshold needs a count and a window")
        return ValidationResult(True)
    if compiled.search(""):
        return ValidationResult(False, "matches the empty string")

    corpus = baseline if baseline is not None else benign_baseline()
    started = time.perf_counter()
    hits = sum(1 for rec in corpus if compiled.search(rec.get(draft.match_field, "")))
    if time.perf_counter() - started > 0.25:
        return ValidationResult(False, "too slow on the baseline replay")
    if corpus and hits / len(corpus) > MAX_BASELINE_FP_RATE:
        return ValidationResult(False, f"fires on {hits}/{len(corpus)} known-good requests", hits)
    return ValidationResult(True, baseline_matches=hits)


def validate_all(drafts: List[PatternDraft]) -> Tuple[List[PatternDraft], List[Tuple[PatternDraft, str]]]:
    accepted, rejected = [], []
    for d in drafts:
        res = validate(d)
        (accepted.append(d) if res.ok else rejected.append((d, res.reason)))
    return accepted, rejected
