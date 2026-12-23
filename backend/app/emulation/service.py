"""Database operations for threats, emulation versions, runs and pipeline progress."""
from __future__ import annotations

import hashlib
import logging
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional, Tuple

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.threat import (
    EMULATION_APPROVED,
    EMULATION_AWAITING_APPROVAL,
    EMULATION_FAILED,
    EMULATION_REJECTED,
    EMULATION_RETIRED,
    SURFACE_EVENT,
    SURFACE_WEB,
    THREAT_SOURCE_LEARNED,
    THREAT_SOURCE_SEED,
    Emulation,
    EmulationRun,
    Threat,
    ThreatPipelineRun,
)
from app.models.threat_pattern import ThreatPattern

logger = logging.getLogger("sentrix.emulation")

# Event types that show up in a web application's access logs (default surface for a threat).
WEB_EVENT_TYPES = {"SQL_INJECTION", "WEB_EXPLOIT", "AUTH_FAILURE", "RECON", "WEB_SCRAPING"}


def now() -> datetime:
    return datetime.now(timezone.utc)


def sha256(code: str) -> str:
    return hashlib.sha256(code.encode("utf-8")).hexdigest()


def threat_profile(t: Threat) -> Dict[str, Any]:
    return {"id": t.id, "key": t.key, "name": t.name, "kind": t.kind, "source": t.source, "category": t.category,
            "mitre_technique": t.mitre_technique, "severity": t.severity, "event_type": t.event_type,
            "description": t.description, "procedure": t.procedure or [], "observables": t.observables or {},
            "evidence": t.evidence or [], "learned_by": t.learned_by, "first_document_id": t.first_document_id}


def surfaces_of(t: Threat) -> List[str]:
    declared = [s for s in ((t.observables or {}).get("surfaces") or []) if s in (SURFACE_WEB, SURFACE_EVENT)]
    if declared:
        return declared
    return [SURFACE_WEB if t.event_type in WEB_EVENT_TYPES else SURFACE_EVENT]


# ------------------------------------------------------------------------------ seeding
async def seed_catalog(session: AsyncSession) -> Dict[str, int]:
    """Idempotent: insert missing seed threats (refresh seed playbooks) and their seed emulations."""
    from app.threats.catalog import load_seed_emulations, load_seed_threats

    manifest = load_seed_emulations()
    surfaces: Dict[str, List[str]] = {}
    for item in manifest:
        surfaces.setdefault(item["threat"], []).append(item["surface"])
    existing = {t.key: t for t in (await session.execute(select(Threat))).scalars().all()}
    added = 0
    stamp = now()
    for d in load_seed_threats():
        t = existing.get(d["key"])
        observables = dict(d.get("observables") or {})
        observables["surfaces"] = surfaces.get(d["key"], [])
        fields = dict(name=d["name"], kind=d.get("kind", "ATTACK"), category=d["category"],
                      mitre_technique=d.get("mitre_technique"), severity=d["severity"], event_type=d["event_type"],
                      description=d.get("description", ""), triggers=d.get("triggers") or [],
                      signatures=d.get("signatures") or [], threshold=d.get("threshold"), watch=d.get("watch") or [],
                      procedure=d.get("procedure") or [])
        if t is None:
            t = Threat(key=d["key"], source=THREAT_SOURCE_SEED, learned_by="seed", observables=observables,
                       evidence=[], created_at=stamp, updated_at=stamp, **fields)
            session.add(t)
            existing[d["key"]] = t
            added += 1
        elif t.source == THREAT_SOURCE_SEED:
            for k, v in fields.items():
                setattr(t, k, v)
            t.observables = {**(t.observables or {}), "surfaces": observables["surfaces"]}
    await session.flush()
    emulations = 0
    for item in manifest:
        t = existing.get(item["threat"])
        if t is None:
            continue
        has = (await session.execute(select(func.count(Emulation.id)).where(
            Emulation.threat_id == t.id, Emulation.surface == item["surface"]))).scalar_one()
        if has:
            continue
        session.add(Emulation(
            threat_id=t.id, surface=item["surface"], version=1, name=item["name"], description=item["description"],
            code=item["code"], code_sha256=sha256(item["code"]), rate_per_second=float(item["rate_per_second"]),
            status=EMULATION_APPROVED, authored_by="seed", change_note="Seed emulation", approved_by="seed",
            approved_at=stamp, created_at=stamp, updated_at=stamp))
        emulations += 1
    await session.commit()
    return {"threats_added": added, "emulations_added": emulations}


# ------------------------------------------------------------------------------ discovery
async def upsert_discovered(session: AsyncSession, discovered: Iterable[Dict[str, Any]], document_id: str,
                            title: str, learned_by: str) -> Tuple[List[str], List[str]]:
    """Persist the Threat Analyst's findings. New techniques become LEARNED threats (their
    detections go live once validated); known ones gain the document's evidence."""
    new_keys: List[str] = []
    updated: List[str] = []
    stamp = now()
    for d in discovered:
        key = d.get("existing_key") or d["key"]
        t = (await session.execute(select(Threat).where(Threat.key == key))).scalar_one_or_none()
        evidence = [{"document_id": document_id, "title": title, "quote": q} for q in d.get("evidence") or []]
        if t is not None:
            kept = [e for e in (t.evidence or []) if e.get("document_id") != document_id]
            t.evidence = (kept + evidence)[-20:]
            t.updated_at = stamp
            updated.append(key)
            continue
        observables = dict(d.get("observables") or {})
        observables["surfaces"] = d.get("surfaces") or [SURFACE_WEB]
        session.add(Threat(
            key=key, name=d["name"], kind="ATTACK", source=THREAT_SOURCE_LEARNED, category=d["category"],
            mitre_technique=d.get("mitre_technique"), severity=d["severity"], event_type=d["event_type"],
            description=d.get("description", ""), triggers=d.get("triggers") or [], signatures=[], threshold=None,
            watch=[], procedure=d.get("procedure") or [], observables=observables, evidence=evidence,
            learned_by=learned_by[:64], first_document_id=document_id, created_at=stamp, updated_at=stamp))
        new_keys.append(key)
    await session.flush()
    return new_keys, updated


# ------------------------------------------------------------------------------ versions
async def next_version(session: AsyncSession, threat_id: str, surface: str) -> int:
    current = (await session.execute(select(func.max(Emulation.version)).where(
        Emulation.threat_id == threat_id, Emulation.surface == surface))).scalar_one()
    return int(current or 0) + 1


async def create_version(session: AsyncSession, threat: Threat, surface: str, code: str, authored_by: str, *,
                         name: str = "", description: str = "", rate_per_second: float = 4.0, change_note: str = "",
                         parent_id: Optional[str] = None, status: str = "DRAFT") -> Emulation:
    stamp = now()
    emu = Emulation(threat_id=threat.id, surface=surface, version=await next_version(session, threat.id, surface),
                    name=(name or threat.name)[:255], description=description or threat.description[:500],
                    code=code, code_sha256=sha256(code), rate_per_second=rate_per_second, status=status,
                    authored_by=authored_by[:96], change_note=change_note[:2000], parent_id=parent_id,
                    created_at=stamp, updated_at=stamp)
    session.add(emu)
    await session.flush()
    return emu


def apply_verification(emu: Emulation, report: Dict[str, Any], sample: List[Dict[str, Any]]) -> None:
    emu.verification = report
    emu.sample_output = sample
    emu.status = EMULATION_AWAITING_APPROVAL if report.get("passed") else EMULATION_FAILED
    emu.updated_at = now()


async def approve(session: AsyncSession, emu: Emulation, username: str, note: Optional[str] = None) -> Emulation:
    if emu.status != EMULATION_AWAITING_APPROVAL:
        raise ValueError(f"only a verified version awaiting approval can be approved (this one is {emu.status})")
    stamp = now()
    await session.execute(update(Emulation).where(
        Emulation.threat_id == emu.threat_id, Emulation.surface == emu.surface,
        Emulation.status == EMULATION_APPROVED, Emulation.id != emu.id).values(status=EMULATION_RETIRED, updated_at=stamp))
    emu.status = EMULATION_APPROVED
    emu.approved_by = username[:64]
    emu.approved_at = stamp
    emu.review_note = note
    emu.updated_at = stamp
    await _settle_pipeline_runs(session, emu)
    return emu


async def reject(session: AsyncSession, emu: Emulation, username: str, note: Optional[str] = None) -> Emulation:
    if emu.status not in (EMULATION_AWAITING_APPROVAL, EMULATION_FAILED):
        raise ValueError(f"this version is {emu.status} and cannot be rejected")
    emu.status = EMULATION_REJECTED
    emu.approved_by = username[:64]
    emu.review_note = note
    emu.updated_at = now()
    await _settle_pipeline_runs(session, emu)
    return emu


async def _settle_pipeline_runs(session: AsyncSession, emu: Emulation) -> None:
    """A run waiting for approval is done once none of its emulations is still awaiting."""
    # the session does not autoflush: write this decision first, or the count below still sees it pending
    await session.flush()
    runs = (await session.execute(select(ThreatPipelineRun).where(
        ThreatPipelineRun.status == "AWAITING_APPROVAL"))).scalars().all()
    for run in runs:
        ids = set(((run.summary or {}).get("emulation_ids")) or [])
        if emu.id not in ids:
            continue
        pending = (await session.execute(select(func.count(Emulation.id)).where(
            Emulation.id.in_(ids), Emulation.status == EMULATION_AWAITING_APPROVAL))).scalar_one()
        decision = "approved" if emu.status == EMULATION_APPROVED else "rejected"
        log_step(run, "APPROVAL", "done", f"{emu.name} v{emu.version} {decision} by {emu.approved_by}",
                 data={"decision": decision, "by": emu.approved_by, "version": emu.version})
        if not pending:
            run.status = "DONE"
            run.stage = "PUBLISHED"
            log_step(run, "PUBLISHED", "done", "All emulations reviewed")


async def settle_stuck_runs(session: AsyncSession) -> int:
    """Close runs left waiting for approval although every emulation was already reviewed.

    Approvals made before the flush fix above never closed their run. Returns how many were closed.
    """
    closed = 0
    runs = (await session.execute(select(ThreatPipelineRun).where(
        ThreatPipelineRun.status == "AWAITING_APPROVAL"))).scalars().all()
    for run in runs:
        ids = list(((run.summary or {}).get("emulation_ids")) or [])
        if not ids:
            continue
        pending = (await session.execute(select(func.count(Emulation.id)).where(
            Emulation.id.in_(ids), Emulation.status == EMULATION_AWAITING_APPROVAL))).scalar_one()
        if pending:
            continue
        run.status = "DONE"
        run.stage = "PUBLISHED"
        log_step(run, "PUBLISHED", "done", "All emulations reviewed")
        closed += 1
    return closed


# ------------------------------------------------------------------------------ lookups
async def patterns_for(session: AsyncSession, threat_id: str) -> List[Dict[str, Any]]:
    rows = (await session.execute(select(ThreatPattern).where(
        ThreatPattern.threat_id == threat_id, ThreatPattern.status == "ACTIVE"))).scalars().all()
    return [{"id": p.id, "kind": p.kind, "name": p.name, "pattern": p.pattern, "match_field": p.match_field,
             "learned_by": p.learned_by, "document_id": p.document_id,
             "evidence": p.evidence, "rationale": p.rationale} for p in rows]


async def example_code(session: AsyncSession, surface: str, exclude_threat_id: Optional[str] = None) -> Optional[str]:
    stmt = select(Emulation.code).where(Emulation.surface == surface, Emulation.status == EMULATION_APPROVED)
    if exclude_threat_id:
        stmt = stmt.where(Emulation.threat_id != exclude_threat_id)
    return (await session.execute(stmt.order_by(Emulation.authored_by.desc(), Emulation.created_at).limit(1))).scalar_one_or_none()


async def has_live_or_pending(session: AsyncSession, threat_id: str, surface: str) -> bool:
    n = (await session.execute(select(func.count(Emulation.id)).where(
        Emulation.threat_id == threat_id, Emulation.surface == surface,
        Emulation.status.in_((EMULATION_APPROVED, EMULATION_AWAITING_APPROVAL, "VERIFYING"))))).scalar_one()
    return bool(n)


# ------------------------------------------------------------------------------ pipeline progress
RUN_CANCELLED = "CANCELLED"


class RunCancelled(Exception):
    """The pipeline run was stopped by an administrator (its work is rolled back)."""


def log_step(run: ThreatPipelineRun, stage: str, status: str, message: str, threat: Optional[str] = None,
             data: Optional[Dict[str, Any]] = None) -> None:
    """Append a progress step. ``data`` carries structured facts (checks, counts, a code preview) so the
    UI can show exactly what each agent did; it must be JSON-serialisable and small."""
    steps = list(run.steps or [])
    step = {"stage": stage, "status": status, "message": message[:600], "threat": threat, "at": now().isoformat()}
    if data:
        step["data"] = data
    steps.append(step)
    run.steps = steps[-200:]
    run.stage = stage
    run.updated_at = now()


async def new_run(session: AsyncSession, trigger: str, document_id: Optional[str] = None,
                  threat_id: Optional[str] = None) -> ThreatPipelineRun:
    stamp = now()
    run = ThreatPipelineRun(document_id=document_id, threat_id=threat_id, trigger=trigger, status="RUNNING",
                            stage="DISCOVER", steps=[], summary={"emulation_ids": []}, created_at=stamp, updated_at=stamp)
    session.add(run)
    await session.flush()
    return run


async def record_run(session: AsyncSession, emu: Emulation, purpose: str, user: Optional[str], ok: bool,
                     error: Optional[str], records: int, score: Optional[Dict[str, Any]],
                     output: Optional[List[Dict[str, Any]]], logs: Optional[List[str]], duration_ms: int) -> EmulationRun:
    run = EmulationRun(emulation_id=emu.id, purpose=purpose, started_by=user, ok=ok, error=error, records=records,
                       score=score, output=output, logs=logs, duration_ms=duration_ms, created_at=now())
    session.add(run)
    await session.flush()
    return run
