from datetime import datetime, timezone
from typing import List, Optional
import uuid
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.llm_client import LLMClient
from app.ai.vector_store import FAISSVectorStore
from app.core.config import settings
from app.core.exceptions import NotFoundException
from app.models.chat import ChatMessage, ChatSession
from app.models.incident import Incident
from app.models.user import User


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
        incident_id: Optional[str] = None
    ) -> ChatMessage:
        session = await db.get(ChatSession, session_id)
        if not session or session.user_id != user.id:
            raise NotFoundException("Chat session not found")

        active_model = await LLMClient.active_model_label()

        # 1. Store user message
        user_msg = ChatMessage(
            id=uuid.uuid4(),
            session_id=session.id,
            role="user",
            content=content,
            model=active_model
        )
        db.add(user_msg)

        # 2. Retrieve RAG context from FAISS
        vector_store = FAISSVectorStore.get_instance()
        retrieval = vector_store.retrieve(content, top_k=3, mode="mix", threshold=0.15)
        rag_hits = retrieval.chunks
        graph_context = retrieval.context_block(max_entities=6, max_relations=6)
        citations = [
            {
                "document_id": h.get("document_id"),
                "title": h.get("title"),
                "category": h.get("category"),
                "source": h.get("source"),
                "score": h.get("relevance_score")
            }
            for h in rag_hits
        ]

        # 3. Add incident context if provided
        incident_context = ""
        if incident_id:
            incident = await db.get(Incident, incident_id)
            if incident:
                incident_context = (
                    f"\n[Active Incident Context]\nID: {incident.id}\nTitle: {incident.title}\n"
                    f"Severity: {incident.severity}\nStatus: {incident.status}\n"
                    f"Category: {incident.attack_category} ({incident.mitre_technique})\n"
                )

        # 4. Formulate Prompt
        rag_text = "\n\n".join([f"Source: {h['title']}\n{h['text']}" for h in rag_hits])
        system_prompt = (
            "You are the SENTRIX AI Senior SOC Assistant. "
            "You provide technical cybersecurity guidance, incident triage analysis, and response recommendations. "
            "Ground your explanations in official NIST standards, MITRE ATT&CK techniques, and retrieved playbooks. "
            "Always maintain a professional, calm, technical tone suitable for Tier 2/3 SOC analysts."
        )

        user_prompt = (
            f"User Question: {content}\n"
            f"{incident_context}\n"
            f"Grounding Knowledge Documents:\n{rag_text}\n\n"
            + (f"Knowledge Graph Context:\n{graph_context}\n\n" if graph_context else "") +
            "Provide a thorough, structured, technical answer citing relevant defensive strategies."
        )

        # 5. Invoke LLM or Fallback
        response_text = await LLMClient.generate_response(system_prompt, user_prompt, temperature=0.3, json_mode=False)

        # If LLM returned raw JSON, make it readable markdown for chat
        try:
            import json
            parsed = json.loads(response_text)
            if isinstance(parsed, dict) and "triage_summary" in parsed:
                response_text = f"### Triage Assessment\n\n**Severity**: {parsed.get('severity')}\n**Technique**: {parsed.get('mitre_technique_id')}\n\n{parsed.get('triage_summary')}"
            elif isinstance(parsed, dict) and "hypotheses" in parsed:
                lines = ["### Investigative Hypotheses\n"]
                for h in parsed.get("hypotheses", []):
                    lines.append(f"- **Rank {h.get('rank')}: {h.get('title')}** (Confidence: {int(h.get('confidence', 0)*100)}%)")
                lines.append(f"\n{parsed.get('investigation_notes', '')}")
                response_text = "\n".join(lines)
        except Exception:
            pass

        # 6. Store Assistant message
        assistant_msg = ChatMessage(
            id=uuid.uuid4(),
            session_id=session.id,
            role="assistant",
            content=response_text,
            citations=citations,
            model=active_model
        )
        db.add(assistant_msg)

        # Update session title if first exchange
        if session.title == "New SOC Investigation":
            session.title = content[:48] + ("..." if len(content) > 48 else "")
        session.updated_at = datetime.now(timezone.utc)

        await db.commit()
        await db.refresh(assistant_msg)
        return assistant_msg

