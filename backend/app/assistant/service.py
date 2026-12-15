import json
import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple
import uuid
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.llm_client import LLMClient
from app.assistant import blocks as blocks_mod
from app.assistant import context as soc
from app.ai.vector_store import FAISSVectorStore
from app.core.config import settings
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
        """Answer with generative-UI blocks grounded in live SOC data and the knowledge base."""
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
        )
        db.add(user_msg)

        # Knowledge base (Graph RAG) and the live SOC situation
        vector_store = FAISSVectorStore.get_instance()
        retrieval = vector_store.retrieve(content, top_k=3, mode="mix", threshold=0.15)
        rag_hits = retrieval.chunks
        graph_context = retrieval.context_block(max_entities=6, max_relations=6)
        citations = [
            {"document_id": h.get("document_id"), "title": h.get("title"), "category": h.get("category"),
             "source": h.get("source"), "score": h.get("relevance_score")}
            for h in rag_hits
        ]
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

        question_prompts = {}
        if reply_to:
            prev = next((m for m in history if str(m.id) == str(reply_to)), None)
            for b in (prev.blocks or []) if prev else []:
                if b.get("type") == "question":
                    question_prompts[b.get("id")] = b.get("prompt")
        answer_text = "\n".join(f"- {question_prompts.get(k, k)}: {v}" for k, v in (answers or {}).items())

        convo = "\n".join(f"{m.role}: {(m.content or '')[:600]}" for m in history[-6:])
        rag_text = "\n\n".join(f"[{n}] {h['title']}\n{(h.get('text') or '')[:1200]}" for n, h in enumerate(rag_hits, 1))
        system_prompt = (
            "You are the SENTRIX AI SOC Assistant for Tier 2/3 analysts in a simulated SOC. You know the live "
            "situation (incidents, learned attacks and when they occur) from the SOC context, and defensive "
            "practice (NIST SP 800-61r2, MITRE ATT&CK, the knowledge base). You answer with generative UI.\n\n"
            + blocks_mod.SPEC
        )
        user_prompt = (
            f"SOC context:\n{soc.overview_text(overview)}\n\n"
            + (f"{incident_context}\n\n" if incident_context else "")
            + (f"Conversation so far:\n{convo}\n\n" if convo else "")
            + (f"The analyst answered your question:\n{answer_text}\n\n" if answer_text else "")
            + (f"Knowledge base excerpts:\n{rag_text}\n\n" if rag_text else "")
            + (f"Knowledge graph:\n{graph_context}\n\n" if graph_context else "")
            + f"Analyst: {content}\n\nReturn the JSON object only."
        )

        payload, model_label = await _ask_model(system_prompt, user_prompt)
        blocks, follow_ups = blocks_mod.sanitize(payload) if payload else ([], [])
        if not blocks:
            offline = blocks_mod.compose_offline(content, overview, rag_hits, answers, bool(incident_context))
            blocks, follow_ups = blocks_mod.sanitize(offline)
            if payload is None:
                model_label = model_label if model_label.startswith("sentrix") else f"{model_label} (offline fallback)"
        await blocks_mod.resolve(db, blocks)
        blocks = blocks_mod.with_follow_ups(blocks, follow_ups)
        response_text = blocks_mod.to_markdown(blocks)

        assistant_msg = ChatMessage(
            id=uuid.uuid4(), session_id=session.id, role="assistant", content=response_text or "No answer.",
            citations=citations, model=model_label[:64], blocks=blocks,
        )
        db.add(assistant_msg)

        if session.title in ("New SOC Investigation", "New Investigation"):
            session.title = content[:48] + ("..." if len(content) > 48 else "")
        session.updated_at = datetime.now(timezone.utc)

        await db.commit()
        await db.refresh(assistant_msg)
        return assistant_msg


async def _ask_model(system_prompt: str, user_prompt: str) -> Tuple[Optional[Dict[str, Any]], str]:
    """The active provider's JSON answer, or (None, label) when no model is available or it failed
    (the offline composer answers then)."""
    from app.llm import runtime as llm_runtime
    from app.llm.runtime import LLMCallError, complete, resolve_runtime_config

    runtime = await resolve_runtime_config()
    if runtime.is_offline or llm_runtime.breaker_open(runtime):
        return None, runtime.label
    try:
        text, _usage = await complete(runtime, [{"role": "system", "content": system_prompt},
                                                {"role": "user", "content": user_prompt}],
                                      temperature=0.2, max_tokens=4000, json_mode=True, num_retries=0)
    except LLMCallError as exc:
        llm_runtime.record_failure(runtime, exc.kind)
        logger.warning("Assistant model call via %s failed (%s): %s", runtime.label, exc.kind, exc)
        return None, runtime.label
    except Exception as exc:  # never break the chat on a provider bug
        logger.warning("Assistant model call via %s failed: %s", runtime.label, exc)
        return None, runtime.label
    raw = LLMClient.extract_json(text or "")
    if raw:
        try:
            data = json.loads(raw)
            if isinstance(data, dict):
                return data, runtime.label
        except ValueError:
            pass
    plain = LLMClient.strip_reasoning(text or "").strip()
    if plain:  # the model answered in prose: show it as a text block
        return {"blocks": [{"type": "text", "markdown": plain[:4000]}]}, runtime.label
    return None, runtime.label
