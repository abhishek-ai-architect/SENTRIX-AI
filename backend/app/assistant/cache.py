"""Semantic answer cache for the SOC Assistant.

A question that means the same as one answered recently ("show me the most recent incidents" after
"what were the latest detected incidents?") is answered from the cache instead of calling the model
again. Matching uses the local embedding model (cosine similarity) plus a guard on the words that
change an answer while barely moving an embedding: severity, time window, numbers, incident IDs,
IPs, MITRE IDs, the kind of action (detect vs contain vs recover...), the attack named and negation.
"contain SQL injection" and "detect SQL injection" embed at ~0.95 but never share an answer.

An entry is only valid for the SOC state it was written in (``fingerprint``): a new incident, a
newly learned threat or a retrained document invalidates answers that depend on it. Data blocks
(incident tables, charts, evidence) are stored unresolved and re-filled from the database when the
cached answer is served, so their numbers are always live.

Storage is Redis (shared by every API worker), with an in-process fallback; every failure is a
cache miss, never an error.
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import logging
import re
import time
import uuid
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings

logger = logging.getLogger(__name__)

VERSION = "v4"  # bump when the prompt or answer format changes
KEY = f"sentrix:assistant:semcache:{VERSION}"
MAX_ENTRIES = 300
NEURAL_THRESHOLD = 0.88
HASH_THRESHOLD = 0.80  # the offline bag-of-words embedder scores paraphrases lower
LIVE_TTL = 15 * 60  # answers about incidents / the current situation
KNOWLEDGE_TTL = 12 * 3600  # how-to and knowledge answers

_SEVERITY = re.compile(r"\b(critical|high|medium|low|info)\b")
_NUMBER = re.compile(r"\b\d+(?:\.\d+)?\b")
_IDS = re.compile(r"\b(inc-\d{4}-\d+|t\d{4}(?:\.\d{3})?|cve-\d{4}-\d+|\d{1,3}(?:\.\d{1,3}){3}|[a-z0-9]+(?:_[a-z0-9]+){1,})\b")
_TIME = [
    ("today", r"\btoday\b|\b24 ?h(ours)?\b|\blast day\b|\bpast day\b"), ("yesterday", r"\byesterday\b"),
    ("week", r"\bweek\b|\b7 days\b"), ("month", r"\bmonth\b|\b30 days\b"), ("hour", r"\b(last|past) hour\b"),
    ("year", r"\byear\b"), ("now", r"\bright now\b|\bcurrently\b|\bat the moment\b"),
]
_INTENTS = {
    "detect": r"\b(how|ways?) (do |can |should |to )?(i |we |you )?(to )?(detect|identify|spot)\b|\bdetection (rule|logic|signature|query)|"
              r"\bsigns? of\b|\bindicators?\b|\biocs?\b",
    "contain": r"\bcontain|\bblock|\bisolat|\bquarantin|\bstop\b|\bmitigat",
    "eradicate": r"\beradicat|\bremov|\bclean ?up\b|\bpatch",
    "recover": r"\brecover|\brestor",
    "investigate": r"\binvestigat|\broot cause\b|\banaly[sz]",
    "count": r"\bhow many\b|\bcount\b|\bnumber of\b|\btotal\b",
    "chart": r"\bchart|\bgraph|\bplot\b|\btrend|\bover time\b|\bbreakdown\b",
    "compare": r"\bcompar|\bdifference\b|\bversus\b|\bvs\.?\b",
    "when": r"\bwhen\b|\bwhat time\b|\bpeak\b",
    "why": r"\bwhy\b|\breason\b",
    "who": r"\bwho\b|\bwhich (source|ip|host|user)s?\b|\battacker",
    "evidence": r"\bevidence|\blogs?\b|\bproof\b",
    "report": r"\breport|\bemail|\be-mail",
    "learned": r"\blearn",
}
_ATTACKS = {
    "sqli": r"\bsql ?i\b|\bsql injection|\bsqli\b|\bunion select", "xss": r"\bxss\b|\bcross[- ]site script",
    "bruteforce": r"\bbrute[- ]?forc", "stuffing": r"\bcredential stuffing", "spray": r"\bpassword spray",
    "phishing": r"\bphish", "ransomware": r"\bransomware", "rce": r"\brce\b|\bremote code|\bcommand injection|\bshell",
    "traversal": r"\bpath traversal|\bdirectory traversal|\blfi\b", "ddos": r"\bddos\b|\bdenial of service",
    "scan": r"\bscan", "exfil": r"\bexfiltrat", "c2": r"\bc2\b|\bbeacon|\bcommand and control",
    "privesc": r"\bprivilege escalation|\bprivesc", "malware": r"\bmalware|\btrojan", "lateral": r"\blateral movement",
    "ssrf": r"\bssrf\b", "csrf": r"\bcsrf\b", "bot": r"\bbot\b|\bscrap",
}
_NEGATION = re.compile(r"\b(not|no|without|except|exclud\w*|other than|besides)\b")
_LIVE = re.compile(r"\b(incident|incidents|alert|alerts|detected|latest|recent|last|today|yesterday|now|current|open|"
                   r"status|overview|summary|happen\w*|occur\w*|going on|source|ip|attacker|inc-\d{4}-\d+|week|month|hours?)\b")
_FOLLOW_UP = re.compile(r"\b(it|that|this|those|these|them|they|he|she|above|previous|earlier|the first|the second|"
                        r"the third|the last one|same|also|more|again|instead|else)\b")


def normalize(question: str) -> str:
    q = question.lower().strip()
    q = re.sub(r"[^\w\s.:/-]", " ", q)
    return re.sub(r"\s+", " ", q).strip(" .")


def signature(question: str) -> List[str]:
    """Words that must match exactly for two questions to share an answer."""
    q = normalize(question)
    sig = {f"sev:{m}" for m in _SEVERITY.findall(q)}
    sig |= {f"id:{m}" for m in _IDS.findall(q)}
    stripped = _IDS.sub(" ", q)
    sig |= {f"n:{m}" for m in _NUMBER.findall(stripped)}
    sig |= {f"t:{name}" for name, rx in _TIME if re.search(rx, q)}
    sig |= {f"i:{name}" for name, rx in _INTENTS.items() if re.search(rx, q)}
    sig |= {f"a:{name}" for name, rx in _ATTACKS.items() if re.search(rx, q)}
    if _NEGATION.search(q):
        sig.add("neg")
    return sorted(sig)


def is_live(question: str) -> bool:
    """Does the answer depend on the current incidents (vs. general knowledge / how-to)?"""
    return bool(_LIVE.search(normalize(question)))


def eligible(question: str, *, has_history: bool, answers: Any = None, reply_to: Any = None) -> bool:
    """Only self-contained questions are cached: an answer to a question block, or a follow-up that
    refers back to the conversation ("block it", "what about the second one?"), depends on context."""
    if answers or reply_to:
        return False
    q = normalize(question)
    if len(q) < 6 or len(q) > 500:
        return False
    return not (has_history and _FOLLOW_UP.search(q))


async def fingerprint(db: AsyncSession, live: bool, scope: str = "") -> str:
    """The SOC state an answer depends on. Knowledge answers change when documents, threats or
    detections change; live answers also change with every new incident."""
    from app.models.knowledge import KnowledgeDocument
    from app.models.threat import Threat
    from app.models.threat_pattern import ThreatPattern

    parts: List[Any] = [VERSION, scope]
    try:
        parts += list((await db.execute(select(func.count(), func.max(KnowledgeDocument.updated_at))
                                        .where(KnowledgeDocument.status == "INDEXED"))).one())
        parts += list((await db.execute(select(func.count(), func.max(Threat.updated_at)))).one())
        parts += list((await db.execute(select(func.count()).select_from(ThreatPattern)
                                        .where(ThreatPattern.status == "ACTIVE"))).one())
        if live:
            from app.models.incident import Incident

            parts += list((await db.execute(select(func.count(), func.max(Incident.created_at)))).one())
    except Exception as exc:  # unknown state: never share answers across it
        logger.debug("Assistant cache fingerprint failed: %s", exc)
        parts.append(uuid.uuid4().hex)
    return hashlib.sha256("|".join(str(p) for p in parts).encode()).hexdigest()[:24]


# ------------------------------------------------------------------------------ storage
class _Memory:
    def __init__(self):
        self.items: Dict[str, str] = {}

    async def hgetall(self, key):
        return dict(self.items)

    async def hset(self, key, field, value):
        self.items[field] = value

    async def hdel(self, key, *fields):
        for f in fields:
            self.items.pop(f, None)

    async def delete(self, key):
        self.items.clear()


_memory = _Memory()
_redis = None
_redis_down_until = 0.0


async def _store():
    global _redis, _redis_down_until
    if time.monotonic() < _redis_down_until:
        return _memory
    if _redis is None:
        try:
            import redis.asyncio as aioredis

            _redis = aioredis.from_url(settings.REDIS_URL, socket_connect_timeout=1, socket_timeout=2, decode_responses=True)
        except Exception:
            _redis_down_until = time.monotonic() + 60
            return _memory
    return _redis


async def _call(op: str, *args):
    global _redis_down_until
    store = await _store()
    try:
        return await getattr(store, op)(KEY, *args)
    except Exception as exc:
        logger.debug("Assistant cache Redis unavailable (%s); using process memory", exc)
        _redis_down_until = time.monotonic() + 60
        return await getattr(_memory, op)(KEY, *args)


def _embed(text: str) -> Tuple[np.ndarray, bool]:
    from app.rag.embeddings import EmbeddingModel

    model = EmbeddingModel.get()
    return model.embed_query(text), model.is_neural


def _vec_to_str(v: np.ndarray) -> str:
    return base64.b64encode(np.asarray(v, dtype=np.float32).tobytes()).decode()


def _vec_from_str(s: str) -> Optional[np.ndarray]:
    try:
        return np.frombuffer(base64.b64decode(s), dtype=np.float32)
    except Exception:
        return None


async def lookup(question: str, fp: str) -> Optional[Dict[str, Any]]:
    """The best cached answer for a question with the same meaning, or None."""
    try:
        vec, neural = await asyncio.to_thread(_embed, normalize(question))
        raw = await _call("hgetall") or {}
    except Exception as exc:
        logger.debug("Assistant cache lookup failed: %s", exc)
        return None
    now, sig = time.time(), signature(question)
    threshold = NEURAL_THRESHOLD if neural else HASH_THRESHOLD
    best, best_score, expired = None, threshold, []
    for field, value in raw.items():
        try:
            entry = json.loads(value)
        except ValueError:
            expired.append(field)
            continue
        if entry.get("expires", 0) < now:
            expired.append(field)
            continue
        if entry.get("fp") != fp or entry.get("sig") != sig or entry.get("neural") != neural:
            continue
        other = _vec_from_str(entry.get("vec", ""))
        if other is None or other.shape != vec.shape:
            continue
        score = float(np.dot(vec, other))
        if score >= best_score:
            best, best_score = entry, score
    if expired:
        try:
            await _call("hdel", *expired)
        except Exception:
            pass
    if best is None:
        return None
    return {**best["answer"], "similarity": round(best_score, 3), "cached_question": best["question"],
            "cached_at": best["created"], "cache_id": best["id"]}


async def store(question: str, fp: str, answer: Dict[str, Any], live: bool) -> None:
    """Remember an answer: ``answer`` = {prose, payload (unresolved blocks + follow_ups), model}."""
    try:
        vec, neural = await asyncio.to_thread(_embed, normalize(question))
        now = time.time()
        entry = {"id": uuid.uuid4().hex[:12], "question": question[:300], "vec": _vec_to_str(vec), "neural": neural,
                 "sig": signature(question), "fp": fp, "created": now,
                 "expires": now + (LIVE_TTL if live else KNOWLEDGE_TTL), "answer": answer}
        await _call("hset", entry["id"], json.dumps(entry, default=str))
        raw = await _call("hgetall") or {}
        if len(raw) > MAX_ENTRIES:
            ordered = sorted(raw.items(), key=lambda kv: json.loads(kv[1]).get("created", 0) if kv[1].startswith("{") else 0)
            await _call("hdel", *[k for k, _ in ordered[: len(raw) - MAX_ENTRIES]])
    except Exception as exc:
        logger.debug("Assistant cache store failed: %s", exc)


async def clear() -> None:
    try:
        await _call("delete")
    except Exception:
        pass
