"""Learned detection knowledge: the patterns SENTRIX distils from trained documents.

A ``ThreatPattern`` is one piece of detection logic a senior analyst would write after
reading a report: an indicator to block, a log signature to match, a rate threshold to
alert on, or a "what to watch" note that guides investigation. Patterns are linked to the
knowledge document they were learned from (deleted with it) and carry their own track
record (hits, analyst-confirmed true/false positives), which drives their confidence.
"""
import uuid
from datetime import datetime
from typing import Optional

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base

# What kind of detection logic the pattern is
PATTERN_KIND_SIGNATURE = "SIGNATURE"   # regex over log fields (path, query, user agent, message)
PATTERN_KIND_IOC = "IOC"               # literal indicator: IP, domain, hash, URL
PATTERN_KIND_THRESHOLD = "THRESHOLD"   # N matching requests from one source within a window
PATTERN_KIND_WATCH = "WATCH"           # analyst guidance (not machine-matched), fed to agents
PATTERN_KINDS = (PATTERN_KIND_SIGNATURE, PATTERN_KIND_IOC, PATTERN_KIND_THRESHOLD, PATTERN_KIND_WATCH)

# Lifecycle
PATTERN_STATUS_ACTIVE = "ACTIVE"
PATTERN_STATUS_DISABLED = "DISABLED"   # turned off by an analyst
PATTERN_STATUS_NOISY = "NOISY"         # auto-suppressed: too many false positives
PATTERN_STATUSES = (PATTERN_STATUS_ACTIVE, PATTERN_STATUS_DISABLED, PATTERN_STATUS_NOISY)


class ThreatPattern(Base):
    __tablename__ = "threat_patterns"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    document_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("knowledge_documents.id", ondelete="CASCADE"), index=True, nullable=True)
    kind: Mapped[str] = mapped_column(String(16), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    # SIGNATURE: regex; IOC: literal value; THRESHOLD: regex selecting the counted requests;
    # WATCH: the guidance text itself.
    pattern: Mapped[str] = mapped_column(Text, nullable=False)
    # Which record field(s) are matched: any | path | query | user_agent | message | status
    match_field: Mapped[str] = mapped_column(String(32), default="any", nullable=False)
    category: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    mitre_technique: Mapped[Optional[str]] = mapped_column(String(32), index=True, nullable=True)
    severity: Mapped[str] = mapped_column(String(16), nullable=False)
    # SecurityEvent.event_type emitted when the pattern fires (drives rule correlation)
    event_type: Mapped[str] = mapped_column(String(32), nullable=False)
    threshold_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    threshold_window_seconds: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    rationale: Mapped[str] = mapped_column(Text, default="", nullable=False)
    evidence: Mapped[str] = mapped_column(Text, default="", nullable=False)  # source sentence
    learned_by: Mapped[str] = mapped_column(String(32), nullable=False)  # heuristic | llm:<model> | analyst
    status: Mapped[str] = mapped_column(String(16), index=True, default=PATTERN_STATUS_ACTIVE, nullable=False)
    # Track record: confidence = (tp + 1) / (tp + fp + 2) blended with the prior below
    prior_confidence: Mapped[float] = mapped_column(Float, default=0.6, nullable=False)
    hits: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    true_positives: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    false_positives: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    last_matched_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    enabled_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_builtin: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # Which threat in the catalogue this pattern detects (set by the extractor)
    threat_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("threats.id", ondelete="SET NULL"), index=True, nullable=True)
