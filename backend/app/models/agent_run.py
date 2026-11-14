from datetime import datetime, timezone
from typing import Any, Dict, Optional
import uuid
from sqlalchemy import DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.core.database import Base


class AgentRun(Base):
    __tablename__ = "agent_runs"

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid.uuid4())
    )
    incident_id: Mapped[Optional[str]] = mapped_column(
        String(32),
        ForeignKey("incidents.id", ondelete="SET NULL"),
        nullable=True,
        index=True
    )
    agent_type: Mapped[str] = mapped_column(String(64), index=True, nullable=False)  # TRIAGE, INVESTIGATION, RESPONSE_RECOMMENDATION
    status: Mapped[str] = mapped_column(String(32), index=True, default="PENDING", nullable=False)  # PENDING, RUNNING, COMPLETED, FAILED
    model_used: Mapped[str] = mapped_column(String(64), nullable=False)
    input_state: Mapped[Dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    output_state: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSONB, nullable=True)
    tool_calls: Mapped[Optional[Any]] = mapped_column(JSONB, nullable=True)
    error_message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    execution_time_ms: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False
    )
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    # Relationships
    incident: Mapped[Optional["Incident"]] = relationship("Incident", back_populates="agent_runs")

