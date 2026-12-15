"""Threat Emulation Lab API: learned threats, their emulation code, sandbox runs, and the
administrator approval gate.

* Anyone signed in can read threats, emulation code, verification reports and run history.
* Admins and analysts can run any version in the sandbox (synthetic records only).
* Only administrators can edit code, ask the AI to rewrite it, rebuild, approve or reject.
  Edits and rewrites are verified in the background and then wait for approval; no simulator
  runs a version until an administrator approves it.
"""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_admin, get_current_user
from app.core.database import AsyncSessionLocal, get_db
from app.core.exceptions import ForbiddenException, NotFoundException, ValidationException
from app.emulation import records as rec
from app.emulation import service as svc
from app.emulation.runner import SandboxUnavailable, run_code
from app.emulation.sandbox.policy import MAX_CODE_BYTES
from app.emulation.scoring import private_matcher, score as score_records
from app.models.audit import AuditLog
from app.models.knowledge import KnowledgeDocument
from app.models.threat import (
    EMULATION_APPROVED,
    EMULATION_AWAITING_APPROVAL,
    SURFACE_EVENT,
    SURFACE_WEB,
    Emulation,
    EmulationRun,
    Threat,
    ThreatPipelineRun,
)
from app.models.threat_pattern import ThreatPattern
from app.models.user import User

logger = logging.getLogger("sentrix.emulation")

router = APIRouter(tags=["Threat Emulation Lab"])

RUNNER_ROLES = {"admin", "analyst"}
RUN_OUTPUT_LIMIT = 200


# ------------------------------------------------------------------------------ schemas
class EmulationEdit(BaseModel):
    surface: str = Field(..., pattern="^(WEB|EVENT)$")
    code: str = Field(..., min_length=20, max_length=MAX_CODE_BYTES)
    rate_per_second: Optional[float] = Field(None, gt=0, le=30)
    change_note: str = Field("", max_length=1000)
    base_id: Optional[str] = None


class RewriteRequest(BaseModel):
    instruction: str = Field(..., min_length=3, max_length=1000)


class ReviewRequest(BaseModel):
    note: Optional[str] = Field(None, max_length=1000)


class RunRequest(BaseModel):
    count: int = Field(60, ge=1, le=500)
    seed: Optional[int] = Field(None, ge=0, le=2 ** 31)


# ------------------------------------------------------------------------------ helpers
def _emulation_summary(e: Emulation, with_code: bool = False) -> Dict[str, Any]:
    v = e.verification or {}
    out = {"id": e.id, "threat_id": e.threat_id, "surface": e.surface, "version": e.version, "name": e.name,
           "description": e.description, "status": e.status, "authored_by": e.authored_by,
           "change_note": e.change_note, "parent_id": e.parent_id, "rate_per_second": e.rate_per_second,
           "approved_by": e.approved_by, "approved_at": e.approved_at, "review_note": e.review_note,
           "created_at": e.created_at, "updated_at": e.updated_at, "code_sha256": e.code_sha256,
           "passed": v.get("passed"), "failure": v.get("failure"), "attempts": len(v.get("attempts") or [])}
    if with_code:
        out.update(code=e.code, verification=e.verification, sample_output=e.sample_output or [])
    return out


def _run_out(r: EmulationRun, with_output: bool = False) -> Dict[str, Any]:
    out = {"id": r.id, "emulation_id": r.emulation_id, "purpose": r.purpose, "started_by": r.started_by, "ok": r.ok,
           "error": r.error, "records": r.records, "score": r.score, "duration_ms": r.duration_ms,
           "created_at": r.created_at}
    if with_output:
        out.update(output=r.output or [], logs=r.logs or [])
    return out


def _pipeline_out(r: ThreatPipelineRun, doc_title: Optional[str] = None, threat_key: Optional[str] = None) -> Dict[str, Any]:
    return {"id": r.id, "document_id": r.document_id, "document_title": doc_title, "threat_id": r.threat_id,
            "threat_key": threat_key, "trigger": r.trigger, "status": r.status, "stage": r.stage,
            "steps": r.steps or [], "summary": r.summary or {}, "created_at": r.created_at, "updated_at": r.updated_at}


def _audit(db: AsyncSession, user: User, action: str, resource_type: str, resource_id: str, **details: Any) -> None:
    db.add(AuditLog(user_id=user.id, action=action, resource_type=resource_type, resource_id=str(resource_id)[:64],
                    details={k: v for k, v in details.items() if v is not None}))


def _dispatch(task_name: str, inline, *args) -> str:
    """Queue on Celery; if the broker is unreachable, run in this process so the request still
    completes (the run's steps show progress either way)."""
    try:
        from app.workers import tasks

        getattr(tasks, task_name).delay(*args)
        return "queued"
    except Exception as exc:
        logger.warning("Celery unavailable (%s): running %s in the API process", exc.__class__.__name__, task_name)

        async def _inline():
            try:
                await inline(AsyncSessionLocal, *args)
            except Exception:
                logger.exception("Inline %s failed", task_name)

        asyncio.get_running_loop().create_task(_inline())
        return "inline"


async def _get_threat(db: AsyncSession, threat_id: str) -> Threat:
    t = await db.get(Threat, threat_id)
    if t is None:
        t = (await db.execute(select(Threat).where(Threat.key == threat_id))).scalar_one_or_none()
    if t is None:
        raise NotFoundException(f"Threat {threat_id} not found")
    return t


async def _get_emulation(db: AsyncSession, emulation_id: str) -> Emulation:
    e = await db.get(Emulation, emulation_id)
    if e is None:
        raise NotFoundException(f"Emulation {emulation_id} not found")
    return e


# ------------------------------------------------------------------------------ threats
@router.get("/threats")
async def list_threats(current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """Every threat SENTRIX knows, with detection and emulation status."""
    threats = (await db.execute(select(Threat).where(Threat.status == "ACTIVE").order_by(Threat.name))).scalars().all()
    pattern_counts = dict((await db.execute(
        select(ThreatPattern.threat_id, func.count(ThreatPattern.id))
        .where(ThreatPattern.status == "ACTIVE", ThreatPattern.threat_id.is_not(None))
        .group_by(ThreatPattern.threat_id))).all())
    detectable_counts = dict((await db.execute(
        select(ThreatPattern.threat_id, func.count(ThreatPattern.id))
        .where(ThreatPattern.status == "ACTIVE", ThreatPattern.threat_id.is_not(None),
               ThreatPattern.kind.in_(("SIGNATURE", "IOC", "THRESHOLD")))
        .group_by(ThreatPattern.threat_id))).all())
    emus = (await db.execute(select(Emulation).where(Emulation.status.in_(
        (EMULATION_APPROVED, EMULATION_AWAITING_APPROVAL, "VERIFYING", "FAILED"))))).scalars().all()
    by_threat: Dict[str, Dict[str, Dict[str, Any]]] = {}
    for e in sorted(emus, key=lambda x: x.version):
        slot = by_threat.setdefault(e.threat_id, {}).setdefault(e.surface, {"approved": None, "pending": 0,
                                                                            "latest_status": None})
        if e.status == EMULATION_APPROVED:
            slot["approved"] = e.version
        if e.status == EMULATION_AWAITING_APPROVAL:
            slot["pending"] += 1
        slot["latest_status"] = e.status
    out = []
    for t in threats:
        out.append({
            "id": t.id, "key": t.key, "name": t.name, "kind": t.kind, "source": t.source, "category": t.category,
            "mitre_technique": t.mitre_technique, "severity": t.severity, "event_type": t.event_type,
            "description": t.description, "surfaces": svc.surfaces_of(t), "learned_by": t.learned_by,
            "patterns": pattern_counts.get(t.id, 0), "detectable_patterns": detectable_counts.get(t.id, 0),
            "evidence_count": len(t.evidence or []), "emulations": by_threat.get(t.id, {}),
            "pending_approval": sum(s["pending"] for s in by_threat.get(t.id, {}).values()),
            "created_at": t.created_at, "updated_at": t.updated_at,
        })
    return out


@router.get("/threats/pipeline-runs")
async def list_pipeline_runs(document_id: Optional[str] = Query(None), threat_id: Optional[str] = Query(None),
                             status: Optional[str] = Query(None), limit: int = Query(20, ge=1, le=100),
                             current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """Training / rebuild pipeline progress (Threat Analyst -> Detection -> Emulation -> Verify -> Approval)."""
    stmt = (select(ThreatPipelineRun, KnowledgeDocument.title, Threat.key)
            .outerjoin(KnowledgeDocument, KnowledgeDocument.id == ThreatPipelineRun.document_id)
            .outerjoin(Threat, Threat.id == ThreatPipelineRun.threat_id))
    if document_id:
        stmt = stmt.where(ThreatPipelineRun.document_id == document_id)
    if threat_id:
        stmt = stmt.where(ThreatPipelineRun.threat_id == threat_id)
    if status:
        stmt = stmt.where(ThreatPipelineRun.status == status.upper())
    rows = (await db.execute(stmt.order_by(ThreatPipelineRun.created_at.desc()).limit(limit))).all()
    return [_pipeline_out(r, title, key) for r, title, key in rows]


@router.get("/threats/pipeline-runs/{run_id}")
async def get_pipeline_run(run_id: str, current_user: User = Depends(get_current_user),
                           db: AsyncSession = Depends(get_db)):
    run = await db.get(ThreatPipelineRun, run_id)
    if run is None:
        raise NotFoundException("Pipeline run not found")
    doc = await db.get(KnowledgeDocument, run.document_id) if run.document_id else None
    threat = await db.get(Threat, run.threat_id) if run.threat_id else None
    return _pipeline_out(run, doc.title if doc else None, threat.key if threat else None)


@router.get("/threats/{threat_id}")
async def get_threat(threat_id: str, current_user: User = Depends(get_current_user),
                     db: AsyncSession = Depends(get_db)):
    """Threat profile, its detections and every emulation version."""
    t = await _get_threat(db, threat_id)
    patterns = (await db.execute(
        select(ThreatPattern, KnowledgeDocument.title)
        .outerjoin(KnowledgeDocument, KnowledgeDocument.id == ThreatPattern.document_id)
        .where(ThreatPattern.threat_id == t.id).order_by(ThreatPattern.kind, ThreatPattern.name))).all()
    versions = (await db.execute(select(Emulation).where(Emulation.threat_id == t.id)
                                 .order_by(Emulation.surface, Emulation.version.desc()))).scalars().all()
    return {
        **svc.threat_profile(t), "surfaces": svc.surfaces_of(t), "triggers": t.triggers or [],
        "watch": t.watch or [], "created_at": t.created_at, "updated_at": t.updated_at,
        "patterns": [{"id": p.id, "kind": p.kind, "name": p.name, "pattern": p.pattern, "match_field": p.match_field,
                      "status": p.status, "learned_by": p.learned_by, "hits": p.hits, "document_id": p.document_id,
                      "document_title": title, "threshold_count": p.threshold_count,
                      "threshold_window_seconds": p.threshold_window_seconds} for p, title in patterns],
        "emulations": [_emulation_summary(e) for e in versions],
    }


@router.post("/threats/{threat_id}/rebuild")
async def rebuild_threat(threat_id: str, current_user: User = Depends(get_current_admin),
                         db: AsyncSession = Depends(get_db)):
    """Ask the Emulation Engineer for fresh emulations (verified, then awaiting approval)."""
    from app.emulation.pipeline import rebuild_for_run

    t = await _get_threat(db, threat_id)
    if t.kind != "ATTACK":
        raise ValidationException("Only attack threats are rebuilt by the AI; edit operational emulations by hand")
    run = await svc.new_run(db, "REBUILD", threat_id=t.id)
    svc.log_step(run, "EMULATE", "queued", f"Rebuild requested by {current_user.username}", t.key)
    _audit(db, current_user, "EMULATION_REBUILD", "threat", t.id, threat=t.key)
    await db.commit()
    mode = _dispatch("rebuild_threat_task", rebuild_for_run, run.id, t.id)
    return {"run_id": run.id, "dispatch": mode}


@router.post("/threats/{threat_id}/emulations")
async def edit_emulation(threat_id: str, body: EmulationEdit, current_user: User = Depends(get_current_admin),
                         db: AsyncSession = Depends(get_db)):
    """An administrator's edited code: becomes a new version, is verified in the sandbox, then
    waits for approval."""
    from app.emulation.pipeline import edit_for_run
    from app.emulation.sandbox.policy import check

    t = await _get_threat(db, threat_id)
    verdict = check(body.code)
    if not verdict.ok:
        raise ValidationException(f"The code breaks the sandbox policy: {verdict.message()}")
    if body.base_id:
        base = await _get_emulation(db, body.base_id)
        if base.threat_id != t.id or base.surface != body.surface:
            raise ValidationException("base_id belongs to another threat or surface")
    run = await svc.new_run(db, "EDIT", threat_id=t.id)
    svc.log_step(run, "VERIFY", "queued", f"{current_user.username} saved an edited {body.surface.lower()} emulation", t.key)
    _audit(db, current_user, "EMULATION_EDIT", "threat", t.id, threat=t.key, surface=body.surface,
           base_id=body.base_id, note=body.change_note or None)
    await db.commit()
    mode = _dispatch("verify_emulation_task", edit_for_run, run.id, t.id, body.surface, body.code,
                     current_user.username, body.rate_per_second, body.change_note, body.base_id)
    return {"run_id": run.id, "dispatch": mode}


# ------------------------------------------------------------------------------ emulations
@router.get("/emulations/{emulation_id}")
async def get_emulation(emulation_id: str, current_user: User = Depends(get_current_user),
                        db: AsyncSession = Depends(get_db)):
    e = await _get_emulation(db, emulation_id)
    runs = (await db.execute(select(EmulationRun).where(EmulationRun.emulation_id == e.id)
                             .order_by(EmulationRun.created_at.desc()).limit(10))).scalars().all()
    return {**_emulation_summary(e, with_code=True), "runs": [_run_out(r) for r in runs]}


@router.get("/emulation-runs/{run_id}")
async def get_emulation_run(run_id: str, current_user: User = Depends(get_current_user),
                            db: AsyncSession = Depends(get_db)):
    r = await db.get(EmulationRun, run_id)
    if r is None:
        raise NotFoundException("Run not found")
    return _run_out(r, with_output=True)


@router.post("/emulations/{emulation_id}/run")
async def run_emulation(emulation_id: str, body: RunRequest, current_user: User = Depends(get_current_user),
                        db: AsyncSession = Depends(get_db)):
    """Run a version in the sandbox and score its output against the live detections (on a
    private matcher: live counters and threshold windows are not touched). Synthetic records
    only; nothing is ingested."""
    if current_user.role not in RUNNER_ROLES:
        raise ForbiddenException("Only administrators and analysts can run emulations")
    e = await _get_emulation(db, emulation_id)
    t = await db.get(Threat, e.threat_id)
    profile = svc.threat_profile(t)
    try:
        result = await run_code(e.code, e.surface, count=body.count, seed=body.seed, salt=t.key)
    except SandboxUnavailable as exc:
        raise ValidationException(f"The sandbox is unavailable: {exc}")
    normalized, issues = rec.normalize(result.records, e.surface, profile, e.id) if result.ok else ([], [])
    score = None
    if normalized:
        matcher = await private_matcher()
        score = score_records(normalized, e.surface, matcher, t.key, kind=t.kind,
                              spacing_seconds=1.0 if e.surface == SURFACE_EVENT else 0.1)
        score["issues"] = issues
    output = rec_jsonable(normalized[:RUN_OUTPUT_LIMIT])
    run = await svc.record_run(db, e, "MANUAL", current_user.username, result.ok,
                               None if result.ok else result.describe_error(), len(normalized), score,
                               output, result.logs, result.duration_ms)
    _audit(db, current_user, "EMULATION_RUN", "emulation", e.id, threat=t.key, version=e.version, ok=result.ok)
    await db.commit()
    return {**_run_out(run), "output": output, "logs": result.logs, "issues": issues,
            "error_kind": result.kind, "error_line": result.line}


@router.post("/emulations/{emulation_id}/rewrite")
async def rewrite_emulation(emulation_id: str, body: RewriteRequest, current_user: User = Depends(get_current_admin),
                            db: AsyncSession = Depends(get_db)):
    """AI rewrite from a short instruction. The agent receives the threat profile, detections,
    current code and last results itself; the new version is verified, then awaits approval."""
    from app.emulation.pipeline import rewrite_for_run

    e = await _get_emulation(db, emulation_id)
    t = await db.get(Threat, e.threat_id)
    run = await svc.new_run(db, "REWRITE", threat_id=e.threat_id)
    svc.log_step(run, "EMULATE", "queued", f"{current_user.username} asked the AI: {body.instruction}", t.key,
                 {"mode": "rewrite", "instruction": body.instruction[:300], "by": current_user.username})
    _audit(db, current_user, "EMULATION_REWRITE", "emulation", e.id, threat=t.key, version=e.version,
           instruction=body.instruction)
    await db.commit()
    mode = _dispatch("rewrite_emulation_task", rewrite_for_run, run.id, e.id, body.instruction, current_user.username)
    return {"run_id": run.id, "dispatch": mode}


@router.post("/emulations/{emulation_id}/approve")
async def approve_emulation(emulation_id: str, body: ReviewRequest, current_user: User = Depends(get_current_admin),
                            db: AsyncSession = Depends(get_db)):
    """Publish a verified version: simulators start using it and the previous one is retired."""
    e = await _get_emulation(db, emulation_id)
    try:
        await svc.approve(db, e, current_user.username, body.note)
    except ValueError as exc:
        raise ValidationException(str(exc))
    t = await db.get(Threat, e.threat_id)
    t.updated_at = svc.now()  # wakes simulator registries
    _audit(db, current_user, "EMULATION_APPROVE", "emulation", e.id, threat=t.key, version=e.version,
           surface=e.surface, sha256=e.code_sha256, note=body.note)
    await db.commit()
    return _emulation_summary(e)


@router.post("/emulations/{emulation_id}/reject")
async def reject_emulation(emulation_id: str, body: ReviewRequest, current_user: User = Depends(get_current_admin),
                           db: AsyncSession = Depends(get_db)):
    e = await _get_emulation(db, emulation_id)
    try:
        await svc.reject(db, e, current_user.username, body.note)
    except ValueError as exc:
        raise ValidationException(str(exc))
    t = await db.get(Threat, e.threat_id)
    _audit(db, current_user, "EMULATION_REJECT", "emulation", e.id, threat=t.key, version=e.version, note=body.note)
    await db.commit()
    return _emulation_summary(e)


@router.get("/emulation-sdk")
async def emulation_sdk(current_user: User = Depends(get_current_user)):
    """The SDK reference shown next to the code editor."""
    from app.emulation.sandbox.policy import ALLOWED_IMPORTS
    from app.emulation.sandbox.sdk import SDK_REFERENCE

    return {"reference": SDK_REFERENCE, "allowed_imports": sorted(ALLOWED_IMPORTS), "max_code_bytes": MAX_CODE_BYTES,
            "surfaces": [SURFACE_WEB, SURFACE_EVENT]}


def rec_jsonable(records: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    import json

    return json.loads(json.dumps(records, default=str))
