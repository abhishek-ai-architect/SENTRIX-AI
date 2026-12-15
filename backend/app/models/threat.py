"""The threat catalogue and its emulations: data, not code.

* ``Threat`` - one attack technique SENTRIX knows (or one operational condition such as an
  upstream outage). Seeded threats come from ``app/threats/seed``; new ones are discovered by
  the Threat Analyst agent while a document is trained. A threat carries its detection
  playbook (triggers, signatures, threshold, watch items), the attacker procedure and the
  observables its emulation reproduces.
* ``Emulation`` - versioned code (``def generate(ctx)``) that produces the telemetry the threat
  leaves behind, on one surface (``WEB`` access logs or ``EVENT`` sensor telemetry). Only an
  ``APPROVED`` version is runnable by the simulators; approval is an administrator decision.
* ``EmulationRun`` - one sandboxed execution with its output and detection score.
* ``ThreatPipelineRun`` - live progress of the learn -> detect -> emulate -> verify -> approve
  pipeline for one document (or one threat rebuild / rewrite), shown during training.
"""
import uuid
from datetime import datetime
from typing import Any, Dict, List, Optional

from sqlalchemy import DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base

THREAT_KIND_ATTACK = "ATTACK"
THREAT_KIND_OPERATIONAL = "OPERATIONAL"   # not an attack: detections should stay quiet

THREAT_SOURCE_SEED = "SEED"
THREAT_SOURCE_LEARNED = "LEARNED"

SURFACE_WEB = "WEB"       # access-log lines of the lab web shop
SURFACE_EVENT = "EVENT"   # host / network sensor telemetry
SURFACES = (SURFACE_WEB, SURFACE_EVENT)

EMULATION_DRAFT = "DRAFT"
EMULATION_VERIFYING = "VERIFYING"
EMULATION_AWAITING_APPROVAL = "AWAITING_APPROVAL"
EMULATION_APPROVED = "APPROVED"
EMULATION_REJECTED = "REJECTED"
EMULATION_FAILED = "FAILED"          # did not pass verification
EMULATION_RETIRED = "RETIRED"        # replaced by a newer approved version
EMULATION_STATUSES = (EMULATION_DRAFT, EMULATION_VERIFYING, EMULATION_AWAITING_APPROVAL, EMULATION_APPROVED,
                      EMULATION_REJECTED, EMULATION_FAILED, EMULATION_RETIRED)


def _uuid() -> str:
    return str(uuid.uuid4())


class Threat(Base):
    __tablename__ = "threats"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    key: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    kind: Mapped[str] = mapped_column(String(16), default=THREAT_KIND_ATTACK, nullable=False)
    source: Mapped[str] = mapped_column(String(16), default=THREAT_SOURCE_LEARNED, nullable=False)
    category: Mapped[str] = mapped_column(String(64), nullable=False)          # ATT&CK tactic
    mitre_technique: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    severity: Mapped[str] = mapped_column(String(16), nullable=False)
    event_type: Mapped[str] = mapped_column(String(32), nullable=False)        # SecurityEvent.event_type
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    # Detection playbook (used by the extractor for every document that discusses the threat)
    triggers: Mapped[List[str]] = mapped_column(JSONB, default=list, nullable=False)        # regexes over doc text
    signatures: Mapped[List[Dict[str, Any]]] = mapped_column(JSONB, default=list, nullable=False)  # {name, pattern, field}
    threshold: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSONB, nullable=True)       # {name, pattern, field, count, window}
    watch: Mapped[List[str]] = mapped_column(JSONB, default=list, nullable=False)
    # How attackers carry it out and what it looks like (drives the emulation)
    procedure: Mapped[List[str]] = mapped_column(JSONB, default=list, nullable=False)
    observables: Mapped[Dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    evidence: Mapped[List[Dict[str, Any]]] = mapped_column(JSONB, default=list, nullable=False)  # {document_id, title, quote}
    learned_by: Mapped[str] = mapped_column(String(64), default="seed", nullable=False)
    first_document_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("knowledge_documents.id", ondelete="SET NULL"), nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="ACTIVE", nullable=False)  # ACTIVE | RETIRED
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class Emulation(Base):
    __tablename__ = "emulations"
    __table_args__ = (UniqueConstraint("threat_id", "surface", "version", name="uq_emulation_version"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    threat_id: Mapped[str] = mapped_column(String(36), ForeignKey("threats.id", ondelete="CASCADE"),
                                           index=True, nullable=False)
    surface: Mapped[str] = mapped_column(String(8), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    code: Mapped[str] = mapped_column(Text, nullable=False)
    code_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    rate_per_second: Mapped[float] = mapped_column(Float, default=4.0, nullable=False)  # web: records/s at intensity 1
    status: Mapped[str] = mapped_column(String(24), index=True, default=EMULATION_DRAFT, nullable=False)
    authored_by: Mapped[str] = mapped_column(String(96), nullable=False)   # seed | emulation-engineer:<model> | rewrite:<model> | user:<name> | offline-template
    change_note: Mapped[str] = mapped_column(Text, default="", nullable=False)
    parent_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    verification: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSONB, nullable=True)
    sample_output: Mapped[Optional[List[Dict[str, Any]]]] = mapped_column(JSONB, nullable=True)
    approved_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    approved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    review_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class EmulationRun(Base):
    __tablename__ = "emulation_runs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    emulation_id: Mapped[str] = mapped_column(String(36), ForeignKey("emulations.id", ondelete="CASCADE"),
                                              index=True, nullable=False)
    purpose: Mapped[str] = mapped_column(String(16), default="MANUAL", nullable=False)  # MANUAL | VERIFY | SIMULATOR
    started_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    ok: Mapped[bool] = mapped_column(default=False, nullable=False)
    error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    records: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    score: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSONB, nullable=True)
    output: Mapped[Optional[List[Dict[str, Any]]]] = mapped_column(JSONB, nullable=True)  # first records, annotated
    logs: Mapped[Optional[List[str]]] = mapped_column(JSONB, nullable=True)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class ThreatPipelineRun(Base):
    __tablename__ = "threat_pipeline_runs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    document_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("knowledge_documents.id", ondelete="CASCADE"), index=True, nullable=True)
    threat_id: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey("threats.id", ondelete="CASCADE"),
                                                     index=True, nullable=True)
    trigger: Mapped[str] = mapped_column(String(16), default="TRAINING", nullable=False)  # TRAINING | REBUILD | REWRITE | EDIT
    status: Mapped[str] = mapped_column(String(24), default="RUNNING", nullable=False)    # RUNNING | AWAITING_APPROVAL | DONE | FAILED
    stage: Mapped[str] = mapped_column(String(32), default="DISCOVER", nullable=False)
    steps: Mapped[List[Dict[str, Any]]] = mapped_column(JSONB, default=list, nullable=False)  # {stage, status, message, at, threat}
    summary: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSONB, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
