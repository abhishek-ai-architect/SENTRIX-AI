"""Optional LLM detection-engineering pass.

When an AI model is active, the document is also read by the model with a detection-engineer
prompt. Its proposals are parsed strictly and go through the same validation as heuristic
drafts, so a hallucinated or over-broad regex never reaches live matching.
"""
from __future__ import annotations

import json
import logging
from typing import List, Optional

from app.learning.extractor import SEVERITIES, PatternDraft
from app.threats.catalog import Catalog, current as current_catalog
from app.learning.normalize import FIELDS

logger = logging.getLogger("sentrix.learning")

MAX_INPUT_CHARS = 12000

def system_prompt(catalog: Optional[Catalog] = None) -> str:
    """Detection-engineer prompt listing every threat in the catalogue (seeded and learned)."""
    catalog = catalog or current_catalog()
    keys = catalog.keys()
    threats = "\n".join(f"- {c.key}: {c.label} ({c.mitre or 'no technique'}, {c.event_type})"
                        for c in catalog.concepts if c.kind == "ATTACK")
    return (
        "You are a senior detection engineer in a Security Operations Center. Read the threat "
        "document and write detections for web access logs and security events. Return JSON: "
        '{"detections":[{"kind":"SIGNATURE|IOC|THRESHOLD|WATCH","name":"short title",'
        '"pattern":"for SIGNATURE/THRESHOLD a Python regex in lower case; for IOC the literal value; '
        'for WATCH one sentence of investigation guidance","field":"any|path|query|user_agent|message|status|request",'
        '"mitre":"T1234 or T1234.001","severity":"CRITICAL|HIGH|MEDIUM|LOW",'
        '"concept":"' + "|".join(keys) + '",'
        '"threshold_count":null,"window_seconds":null,"rationale":"why this indicates the threat",'
        '"evidence":"the sentence from the document"}]}. '
        "concept is the threat the detection belongs to, one of:\n" + threats + "\n"
        "Rules: the request field reads like '401 post /api/auth/login'. Fields are URL-decoded and lower-cased before matching, so do not add encoding "
        "variants. Only write a pattern you can justify from the document. Prefer specific "
        "signatures over broad ones. At most 15 detections. Do not invent indicators that are not "
        "in the text."
    )


_SYSTEM = system_prompt()


async def llm_patterns(runtime, title: str, text: str, catalog: Optional[Catalog] = None) -> List[PatternDraft]:
    """Raises LLMCallError / ValueError on failure so the caller can record and move on."""
    from app.ai.llm_client import LLMClient
    from app.llm.runtime import complete

    messages = [
        {"role": "system", "content": system_prompt(catalog)},
        {"role": "user", "content": f"Document: {title}\n\n{text[:MAX_INPUT_CHARS]}"},
    ]
    content, _ = await complete(runtime, messages, temperature=0.0, max_tokens=3000,
                                json_mode=True, num_retries=0)
    raw = LLMClient.extract_json(content)
    if not raw:
        raise ValueError("provider returned no JSON object")
    payload = json.loads(raw)
    return parse_llm_detections(payload, f"llm:{runtime.label}"[:32], catalog)


def parse_llm_detections(payload, learned_by: str, catalog: Optional[Catalog] = None) -> List[PatternDraft]:
    catalog = catalog or current_catalog()
    items = payload.get("detections") if isinstance(payload, dict) else None
    if not isinstance(items, list):
        raise ValueError("detections is not a list")
    out: List[PatternDraft] = []
    for item in items[:15]:
        if not isinstance(item, dict):
            continue
        kind = str(item.get("kind", "")).upper()
        pattern = str(item.get("pattern") or "").strip()
        if kind not in ("SIGNATURE", "IOC", "THRESHOLD", "WATCH") or not pattern:
            continue
        concept = catalog.by_key.get(str(item.get("concept", "")).upper())
        if concept is None:
            continue
        field_name = str(item.get("field") or "any").lower()
        severity = str(item.get("severity") or concept.severity).upper()
        mitre = str(item.get("mitre") or concept.mitre).upper()[:32]
        count = item.get("threshold_count")
        window = item.get("window_seconds")
        out.append(PatternDraft(
            kind=kind, name=str(item.get("name") or concept.label)[:255],
            pattern=pattern if kind in ("WATCH", "IOC") else pattern.lower(),
            match_field=field_name if field_name in FIELDS else "any",
            category=concept.category, severity=severity if severity in SEVERITIES else concept.severity,
            event_type=concept.event_type, mitre_technique=mitre if mitre.startswith("T") else concept.mitre,
            threshold_count=int(count) if isinstance(count, (int, float)) and count > 0 else None,
            threshold_window_seconds=int(window) if isinstance(window, (int, float)) and window > 0 else None,
            rationale=str(item.get("rationale") or "")[:1000], evidence=str(item.get("evidence") or "")[:500],
            learned_by=learned_by, prior_confidence=0.55, threat_key=concept.key,
        ))
    return out
