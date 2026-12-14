import uuid
from typing import Any, Dict, List, Optional
from sqlalchemy import Boolean, ForeignKey, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.core.database import Base
from app.models.base import TimestampMixin


class IncidentEvent(Base):
    __tablename__ = "incident_events"

    incident_id: Mapped[str] = mapped_column(
        String(32),
        ForeignKey("incidents.id", ondelete="CASCADE"),
        primary_key=True
    )
    event_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("security_events.id", ondelete="CASCADE"),
        primary_key=True
    )


class Incident(Base, TimestampMixin):
    __tablename__ = "incidents"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)  # e.g. INC-2026-0001
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    severity: Mapped[str] = mapped_column(String(16), index=True, nullable=False)  # CRITICAL, HIGH, MEDIUM, LOW, INFO
    status: Mapped[str] = mapped_column(
        String(32),
        index=True,
        default="NEW",
        nullable=False
    )  # NEW, TRIAGED, INVESTIGATING, CONTAINED, RESOLVED, CLOSED
    attack_category: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    mitre_technique: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    source_ip: Mapped[Optional[str]] = mapped_column(String(45), nullable=True)
    destination_ip: Mapped[Optional[str]] = mapped_column(String(45), nullable=True)
    event_count: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    
    assigned_to_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True
    )
    
    triage_summary: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    investigation_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    hypotheses_json: Mapped[Optional[List[Dict[str, Any]]]] = mapped_column(JSONB, nullable=True)
    response_recommendations: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSONB, nullable=True)
    human_approved: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # Analyst verdict (TRUE_POSITIVE / FALSE_POSITIVE): feeds learned-pattern confidence
    analyst_verdict: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    approved_by_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True
    )

    # Relationships
    assigned_to: Mapped[Optional["User"]] = relationship("User", foreign_keys=[assigned_to_id])
    approved_by: Mapped[Optional["User"]] = relationship("User", foreign_keys=[approved_by_id])
    agent_runs: Mapped[List["AgentRun"]] = relationship("AgentRun", back_populates="incident", cascade="all, delete-orphan")

