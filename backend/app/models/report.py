from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
import uuid
from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.core.database import Base


class Report(Base):
    __tablename__ = "reports"

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid.uuid4())
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    report_type: Mapped[str] = mapped_column(
        String(64),
        index=True,
        nullable=False
    )  # INCIDENT_SUMMARY, EXECUTIVE_BRIEF, THREAT_ANALYSIS
    incident_id: Mapped[Optional[str]] = mapped_column(
        String(32),
        ForeignKey("incidents.id", ondelete="SET NULL"),
        nullable=True
    )
    markdown_content: Mapped[str] = mapped_column(Text, nullable=False)
    metadata_json: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSONB, nullable=True)
    created_by_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False
    )
    # Attack reports written automatically for every incident (source AUTO) carry structured data
    # for the /reports filters and the detail view; manual reports leave these empty.
    source: Mapped[str] = mapped_column(String(16), default="MANUAL", server_default="MANUAL", nullable=False, index=True)
    severity: Mapped[Optional[str]] = mapped_column(String(16), nullable=True, index=True)
    status: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    threat_key: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    threat_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    source_ips: Mapped[Optional[List[str]]] = mapped_column(JSONB, nullable=True)
    event_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    first_seen: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    last_seen: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    data_json: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSONB, nullable=True)
    updated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    # Relationships
    created_by: Mapped[Optional["User"]] = relationship("User")
    incident: Mapped[Optional["Incident"]] = relationship("Incident")

