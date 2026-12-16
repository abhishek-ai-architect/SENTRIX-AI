import asyncio
import logging
import re
from datetime import datetime, timezone
from typing import Any, AsyncIterator, Dict, List, Optional
import uuid
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.llm_client import LLMClient
from app.assistant import blocks as blocks_mod
from app.assistant import cache as answer_cache
from app.assistant import context as soc
from app.ai.vector_store import FAISSVectorStore
from app.core.exceptions import NotFoundException
from app.models.chat import ChatMessage, ChatSession
from app.models.incident import Incident
from app.models.user import User

logger = logging.getLogger(__name__)


class AssistantService:
    @staticmethod
    async def create_session(db: AsyncSession, user: User, title: str = "New SOC Investigation") -> ChatSession:
        session = ChatSession(
            id=uuid.uuid4(),
            user_id=user.id,
            title=title
        )
        db.add(session)
        await db.commit()
        await db.refresh(session)
        return session

    @staticmethod
    async def list_sessions(db: AsyncSession, user: User) -> List[ChatSession]:
        stmt = (
            select(ChatSession)
            .where(ChatSession.user_id == user.id)
            .order_by(ChatSession.updated_at.desc())
        )
        result = await db.execute(stmt)
        return list(result.scalars().all())

    @staticmethod
    async def get_messages(db: AsyncSession, session_id: uuid.UUID, user: User) -> List[ChatMessage]:
        session = await db.get(ChatSession, session_id)
        if not session or session.user_id != user.id:
            raise NotFoundException("Chat session not found")

        stmt = select(ChatMessage).where(ChatMessage.session_id == session_id).order_by(ChatMessage.created_at.asc())
        result = await db.execute(stmt)
        return list(result.scalars().all())

    @staticmethod
    async def send_message(
        db: AsyncSession,
        session_id: uuid.UUID,
        user: User,
        content: str,
        incident_id: Optional[str] = None,
        answers: Optional[Dict[str, Any]] = None,
        reply_to: Optional[str] = None,
    ) -> ChatMessage:
        """Answer in one response (the streaming endpoint is preferred)."""
        message = None
        async for event in AssistantService.answer_stream(db, session_id, user, content, incident_id, answers, reply_to,
                                                          pace=False):
            if event["type"] == "done":
                message = event["_message"]
        return message

    @staticmethod
    async def answer_stream(
        db: AsyncSession,
        session_id: uuid.UUID,
        user: User,
        content: str,
        incident_id: Optional[str] = None,
        answers: Optional[Dict[str, Any]] = None,
        reply_to: Optional[str] = None,
        pace: bool = True,
    ) -> AsyncIterator[Dict[str, Any]]:
        """Answer with generative-UI blocks grounded in live SOC data and the knowledge base, as events:
        start, status*, delta* (the answer text as it is written), blocks (data blocks, filled from the
        database), done (the saved message). Repeated questions with the same meaning are served from
        the semantic cache. The question and answer are saved together at the end."""
        session = await db.get(ChatSession, session_id)
        if not session or session.user_id != user.id:
            raise NotFoundException("Chat session not found")

        history = (await db.execute(
            select(ChatMessage).where(ChatMessage.session_id == session.id)
            .order_by(ChatMessage.created_at.desc()).limit(8)
        )).scalars().all()[::-1]

        user_msg = ChatMessage(
            id=uuid.uuid4(), session_id=session.id, role="user", content=content,
            meta={"answers": answers, "reply_to": reply_to} if answers else None,
            created_at=datetime.now(timezone.utc),
        )
        yield {"type": "start", "user_message": _message_dict(user_msg)}
        yield {"type": "status", "stage": "context", "text": "Reading the live SOC data"}

        overview = await soc.overview(db)
        incident_context = ""
        if incident_id:
            incident = await db.get(Incident, incident_id)
            if incident:
                incident_context = (
                    f"Active incident: {incident.id} \"{incident.title}\" severity {incident.severity}, status {incident.status}, "
                    f"{incident.attack_category} ({incident.mitre_technique}), source {incident.source_ip}, "
                    f"{incident.event_count} events, opened {incident.created_at:%Y-%m-%d %H:%M} UTC."
                )
        default_incident = incident_id or _mentioned_incident(content) or next(
            (i["id"] for i in overview.get("recent_incidents") or []), None)

        # Semantic cache: the same question (same meaning, same SOC state) is answered from memory.
        cacheable = answer_cache.eligible(content, has_history=bool(history), answers=answers, reply_to=reply_to)
        live = answer_cache.is_live(content) or bool(incident_id)
        fp = await answer_cache.fingerprint(db, live, scope=incident_id or "") if cacheable else ""
        hit = await answer_cache.lookup(content, fp) if cacheable else None

        prose, payload, model_label, citations, meta = "", None, "", [], None
        if hit:
            yield {"type": "status", "stage": "cache", "text": "Answered this before: using the saved answer"}
            prose, payload, citations = hit.get("prose") or "", hit.get("payload"), hit.get("citations") or []
            model_label = f"{hit.get('model') or 'cache'} · cached"
            meta = {"cached": True, "similarity": hit["similarity"], "cached_question": hit["cached_question"],
                    "cached_at": hit["cached_at"]}
            async for chunk in _typewrite(prose, pace, fast=True):
                yield {"type": "delta", "text": chunk}
        else:
            yield {"type": "status", "stage": "knowledge", "text": "Searching the knowledge graph"}
            vector_store = FAISSVectorStore.get_instance()
            retrieval = vector_store.retrieve(content, top_k=3, mode="mix", threshold=0.15)
            rag_hits = retrieval.chunks
            graph_context = retrieval.context_block(max_entities=6, max_relations=6)
            citations = [
                {"document_id": h.get("document_id"), "title": h.get("title"), "category": h.get("category"),
                 "source": h.get("source"), "score": h.get("relevance_score")}
                for h in rag_hits
            ]

            question_prompts = {}
            if reply_to:
                prev = next((m for m in history if str(m.id) == str(reply_to)), None)
                for b in (prev.blocks or []) if prev else []:
                    if b.get("type") == "question":
                        question_prompts[b.get("id")] = b.get("prompt")
            answer_text = "\n".join(f"- {question_prompts.get(k, k)}: {v}" for k, v in (answers or {}).items())

            convo = "\n".join(f"{m.role}: {(m.content or '')[:400]}" for m in history[-6:])
            rag_text = "\n\n".join(f"[{n}] {h['title']}\n{(h.get('text') or '')[:1000]}" for n, h in enumerate(rag_hits, 1))
            system_prompt = (
                "You are the SENTRIX AI SOC Assistant for Tier 2/3 analysts. You know the live situation (incidents, "
                "learned attacks and when they occur) from the SOC context, and defensive practice (NIST SP 800-61, "
                "MITRE ATT&CK, the knowledge base). Answer like a senior SOC engineer briefing a colleague: precise, "
                "brief, evidence first.\n\n" + blocks_mod.SPEC
            )
            user_prompt = (
                f"SOC context:\n{soc.overview_text(overview)}\n\n"
                + (f"{incident_context}\n\n" if incident_context else "")
                + (f"Conversation so far:\n{convo}\n\n" if convo else "")
                + (f"The analyst answered your question:\n{answer_text}\n\n" if answer_text else "")
                + (f"Knowledge base excerpts:\n{rag_text}\n\n" if rag_text else "")
                + (f"Knowledge graph:\n{graph_context}\n\n" if graph_context else "")
                + f"Analyst: {content}"
            )

            yield {"type": "status", "stage": "model", "text": "Writing the answer"}
            model_ok = False
            async for event in _stream_model(system_prompt, user_prompt):
                if event["type"] == "delta":
                    yield event
                elif event["type"] == "status":
                    yield event
                elif event["type"] == "result":
                    prose, payload, model_label, model_ok = event["prose"], event["payload"], event["model"], event["ok"]
            if not model_ok and not prose:
                offline = blocks_mod.compose_offline(content, overview, rag_hits, answers, bool(incident_context))
                payload = offline
                model_label = model_label if model_label.startswith("sentrix") else f"{model_label} (offline fallback)"
                prose = _lead_text(offline)
                async for chunk in _typewrite(prose, pace):
                    yield {"type": "delta", "text": chunk}
            elif model_ok and cacheable and (prose or (payload or {}).get("blocks")):
                await answer_cache.store(content, fp, {"prose": prose, "payload": payload, "model": model_label,
                                                       "citations": citations}, live)

        blocks = _assemble(prose, payload)
        follow_ups = blocks_mod.sanitize(payload)[1] if payload else []
        await blocks_mod.resolve(db, blocks, default_incident=default_incident)
        if blocks and blocks[0]["type"] != "text":
            lead = _lead_for(blocks, overview)
            if lead:
                blocks.insert(0, {"type": "text", "markdown": lead})
                if not prose:  # nothing was streamed yet; otherwise the saved message replaces the draft
                    async for chunk in _typewrite(lead, pace, fast=True):
                        yield {"type": "delta", "text": chunk}
        blocks = blocks_mod.with_follow_ups(blocks, follow_ups)
        extra = blocks[1:] if blocks and blocks[0]["type"] == "text" else blocks
        if extra:
            yield {"type": "blocks", "blocks": extra}
        response_text = blocks_mod.to_markdown(blocks)

        assistant_msg = ChatMessage(
            id=uuid.uuid4(), session_id=session.id, role="assistant", content=response_text or "No answer.",
            citations=citations, model=(model_label or "sentrix")[:64], blocks=blocks, meta=meta,
            created_at=datetime.now(timezone.utc),
        )
        db.add(user_msg)
        db.add(assistant_msg)
        if session.title in ("New SOC Investigation", "New Investigation"):
            session.title = content[:48] + ("..." if len(content) > 48 else "")
        session.updated_at = datetime.now(timezone.utc)
        await db.commit()
        await db.refresh(assistant_msg)
        yield {"type": "done", "message": _message_dict(assistant_msg), "_message": assistant_msg}


_INC = re.compile(r"\bINC-\d{4}-\d{1,8}\b", re.I)


def _mentioned_incident(text: str) -> Optional[str]:
    m = _INC.search(text or "")
    return m.group(0).upper() if m else None


def _message_dict(m: ChatMessage) -> Dict[str, Any]:
    return {"id": str(m.id), "session_id": str(m.session_id), "role": m.role, "content": m.content,
            "citations": m.citations, "model": m.model, "blocks": m.blocks, "meta": m.meta,
            "created_at": (m.created_at or datetime.now(timezone.utc)).isoformat()}


def _lead_text(payload: Dict[str, Any]) -> str:
    """The first text block of a composed answer (streamed as the answer text)."""
    for b in payload.get("blocks") or []:
        if b.get("type") == "text" and b.get("markdown"):
            return str(b["markdown"])
    return ""


_INCIDENT_BULLET = re.compile(r"^\s*(?:[-*•]|\d+[.)])\s+.*\bINC-\d{4}-\d+")


def _lead_for(blocks: List[Dict[str, Any]], overview: Dict[str, Any]) -> str:
    """One sentence that answers when the model only returned blocks (a table without a word)."""
    for b in blocks:
        if b["type"] == "incidents" and b.get("rows"):
            r = b["rows"][0]
            seen = str(r.get("last_seen") or "")[:16].replace("T", " ")
            n = len(b["rows"])
            return (f"{n} incident{'s' if n != 1 else ''} match. Latest: **{r['id']}**, {r['severity']} "
                    f"{r.get('threat') or r['title']}, last seen **{seen} UTC**.")
        if b["type"] == "incidents":
            return "No incidents match."
        if b["type"] == "evidence" and b.get("lines"):
            return f"Key evidence for **{b['incident']}**: {b.get('summary') or ''}".strip()
        if b["type"] == "threats" and b.get("items"):
            names = ", ".join(t["name"] for t in b["items"][:4])
            return f"SENTRIX has learned {len(b['items'])} attacks: {names}{'…' if len(b['items']) > 4 else ''}."
    return ""


def _assemble(prose: str, payload: Optional[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """The streamed text first, then the structured blocks (minus text the stream already showed)."""
    blocks = blocks_mod.sanitize(payload)[0] if payload else []
    prose = re.sub(r"(?m)^#{1,6}\s*(.+?)\s*#*$", r"**\1**", prose or "").strip()
    if any(b["type"] == "incidents" for b in blocks):
        # the incident table shows them: drop text bullets that only list incidents, and a header left alone
        lines = [ln for ln in prose.splitlines() if not _INCIDENT_BULLET.match(ln)]
        while lines and (not lines[-1].strip() or lines[-1].rstrip(" *_").endswith(":")):
            lines.pop()
        prose = "\n".join(lines).strip()
    if prose:
        blocks = [{"type": "text", "markdown": prose[:blocks_mod.TEXT_LIMIT]}] + [b for b in blocks if b["type"] != "text"]
    return blocks


async def _typewrite(text: str, pace: bool = True, fast: bool = False) -> AsyncIterator[str]:
    """Stream text that already exists (cached or offline answers) in small chunks like a model would."""
    if not text:
        return
    if not pace:
        yield text
        return
    words = re.findall(r"\S+\s*|\s+", text)
    step = 4 if fast else 3
    for i in range(0, len(words), step):
        yield "".join(words[i:i + step])
        await asyncio.sleep(0.008 if fast else 0.018)


_EVIDENCE_SECTION = re.compile(
    r"\n\s*(?:(?:#{1,6}\s*|\*\*|__)(?:key )?evidence\b[^\n]{0,60}|(?:key )?evidence\b[^\n]{0,50}:\s*)\n", re.I)
_EVIDENCE_PREFIX = re.compile(r"^\s*(?:#{1,6}\s*|\*\*|__)?(?:k(?:e(?:y(?: (?:e\w*)?)?)?)?|e\w{0,7})?$", re.I)


class _ProseSplitter:
    """Separates the streamed answer text from the JSON blocks after ``blocks.MARK``. Holds back a
    possible partial marker, and buffers a model that answers with a JSON object instead of text."""

    def __init__(self):
        self.buf = ""
        self.raw = ""
        self.mode: Optional[str] = None  # None until the first characters arrive, then "prose" or "json"
        self.done = False
        self.cut_evidence = False

    def feed(self, delta: str) -> str:
        self.raw += delta
        if self.done:
            return ""
        self.buf += delta
        if self.mode is None:
            head = self.buf.lstrip()
            if not head:
                return ""
            if head.startswith("`") and len(head) < 8:
                return ""
            self.mode = "json" if head.startswith("{") or head.lower().startswith("```json") else "prose"
        if self.mode == "json":
            return ""
        mark = blocks_mod.MARK
        i = self.buf.find(mark)
        cut = _EVIDENCE_SECTION.search(self.buf)
        if cut and (i < 0 or cut.start() < i):
            # The evidence block shows the log lines: drop an "Evidence" section the model wrote anyway.
            out, self.buf, self.done, self.cut_evidence = self.buf[:cut.start()], "", True, True
            return out
        if i >= 0:
            out, self.buf, self.done = self.buf[:i], "", True
            return out
        safe = len(self.buf)
        for k in range(min(len(mark) - 1, len(self.buf)), 0, -1):
            if mark.startswith(self.buf[-k:]):
                safe = len(self.buf) - k
                break
        nl = self.buf.rfind("\n")
        if nl != -1 and len(self.buf) - nl <= 16 and _EVIDENCE_PREFIX.match(self.buf[nl + 1:]):
            safe = min(safe, nl)  # the last line may be starting an "Evidence" heading: wait for more
        out, self.buf = self.buf[:safe], self.buf[safe:]
        return out

    def flush(self) -> str:
        if self.mode == "prose" and not self.done:
            out, self.buf = self.buf, ""
            return out
        return ""


async def _stream_model(system_prompt: str, user_prompt: str) -> AsyncIterator[Dict[str, Any]]:
    """Stream the active provider's answer: delta events for the text, then one result event with the
    text, the parsed blocks and whether the model answered (ok=False: fall back to the offline composer)."""
    from app.llm import runtime as llm_runtime
    from app.llm.runtime import LLMCallError, ReasoningProgress, resolve_runtime_config, stream_complete

    runtime = await resolve_runtime_config()
    if runtime.is_offline or llm_runtime.breaker_open(runtime):
        yield {"type": "result", "prose": "", "payload": None, "model": runtime.label, "ok": False}
        return
    splitter = _ProseSplitter()
    streamed = ""
    try:
        async for part in stream_complete(runtime, [{"role": "system", "content": system_prompt},
                                                    {"role": "user", "content": user_prompt}],
                                          temperature=0.2, max_tokens=1500, report_reasoning=True,
                                          reasoning_effort="low"):
            if isinstance(part, ReasoningProgress):
                yield {"type": "status", "stage": "thinking", "text": "Thinking"}
                continue
            out = splitter.feed(part)
            if out:
                streamed += out
                yield {"type": "delta", "text": out}
        tail = splitter.flush()
        if tail:
            streamed += tail
            yield {"type": "delta", "text": tail}
    except LLMCallError as exc:
        llm_runtime.record_failure(runtime, exc.kind)
        logger.warning("Assistant model call via %s failed (%s): %s", runtime.label, exc.kind, exc)
        if not streamed.strip():
            yield {"type": "result", "prose": "", "payload": None, "model": runtime.label, "ok": False}
            return
    except Exception as exc:  # never break the chat on a provider bug
        logger.warning("Assistant model call via %s failed: %s", runtime.label, exc)
        if not streamed.strip():
            yield {"type": "result", "prose": "", "payload": None, "model": runtime.label, "ok": False}
            return

    text = LLMClient.strip_reasoning(splitter.raw or "")
    prose, payload = blocks_mod.split_answer(text)
    if splitter.cut_evidence:
        prose = streamed.strip()
        payload = dict(payload or {})
        if not any(isinstance(b, dict) and b.get("type") == "evidence" for b in payload.get("blocks") or []):
            payload["blocks"] = [{"type": "evidence"}] + list(payload.get("blocks") or [])
    if splitter.mode == "json" and prose == "" and payload:
        # The model answered with a JSON object: stream its lead text now.
        lead = _lead_text(payload)
        if lead:
            payload = {**payload, "blocks": [b for b in payload.get("blocks") or []
                                             if not (isinstance(b, dict) and b.get("type") == "text" and b.get("markdown") == lead)]}
            prose = lead
            async for chunk in _typewrite(lead):
                yield {"type": "delta", "text": chunk}
    if not prose and not payload:
        yield {"type": "result", "prose": "", "payload": None, "model": runtime.label, "ok": False}
        return
    yield {"type": "result", "prose": prose, "payload": payload, "model": runtime.label, "ok": True}
