"""Build, fix and verify emulations: a bounded LangGraph loop with an approval gate.

Training is **template-first**: the first version of a new threat's emulation is built from the
detections SENTRIX just learned (``app.emulation.template``, no AI, about a second) and verified
without the AI judge. AI-written code is used only when no template can be built, or when an
administrator asks for it (Rebuild with AI, rewrite); those runs have a hard time budget
(EMULATION_AI_BUDGET_SECONDS) and at most EMULATION_MAX_ATTEMPTS attempts, and a rebuild falls back
to the template when the AI fails or runs out of time.

    author ──► verify ──► finish            (passed: AWAITING_APPROVAL)
      ▲          │
      │          ├─ detection miss, output faithful ──► refine_detections ──► verify   (once)
      └──────────┘  other failure, attempts left (max EMULATION_MAX_ATTEMPTS)
                    otherwise ──► finish     (FAILED, with the verifier's reasons)

Modes: ``build`` (new threat, from training or a rebuild), ``rewrite`` (administrator's short
instruction applied by the AI with full context), ``verify`` (an administrator's hand edit:
verified once, never rewritten by the AI). The graph state is persisted at the end as one
``Emulation`` version plus its full attempt history; a passed version waits for an
administrator's approval before any simulator can run it.
"""
from __future__ import annotations

import asyncio
import logging
import time
from typing import Any, Dict, List, Optional, TypedDict

from app.core.config import settings
from app.emulation import agents
from app.emulation import service as svc
from app.emulation import template
from app.emulation.scoring import private_matcher
from app.emulation.verify import verify
from app.learning.validation import validate_all
from app.models.threat import EMULATION_VERIFYING, Emulation, Threat, ThreatPipelineRun

logger = logging.getLogger("sentrix.emulation")


class BuildState(TypedDict, total=False):
    threat: Dict[str, Any]
    surface: str
    mode: str                      # build | rewrite | verify
    instruction: Optional[str]
    base_code: Optional[str]       # rewrite: the version being changed; verify: the edited code
    last_report: Optional[Dict[str, Any]]
    patterns: List[Dict[str, Any]]
    example: Optional[str]
    attempt: int
    refined: bool
    code: Optional[str]
    meta: Dict[str, Any]
    author: str
    report: Optional[Dict[str, Any]]
    sample: List[Dict[str, Any]]
    history: List[Dict[str, Any]]
    best: Optional[Dict[str, Any]]   # best verified attempt so far: {code, meta, author, report, sample}
    refine_added: int
    template_tried: bool
    done: bool


class Builder:
    """Runs the graph for one (threat, surface) with a session factory and an optional model."""

    def __init__(self, factory, runtime, run_id: Optional[str] = None, template_first: bool = False):
        self.factory = factory
        self.runtime = runtime
        self.run_id = run_id
        self.template_first = template_first
        self.max_attempts = max(1, settings.EMULATION_MAX_ATTEMPTS)
        self.budget = max(10, settings.EMULATION_AI_BUDGET_SECONDS)
        self.deadline: Optional[float] = None
        self.matcher = None

    def _remaining(self) -> float:
        return max(0.0, (self.deadline or time.monotonic() + self.budget) - time.monotonic())

    async def _ai(self, coro):
        """One AI call inside the run's time budget."""
        remaining = self._remaining()
        if remaining < 5:
            coro.close()
            raise agents.AgentError(f"the AI ran out of its {self.budget}s time budget", "TIMEOUT")
        try:
            return await asyncio.wait_for(coro, timeout=remaining)
        except asyncio.TimeoutError:
            raise agents.AgentError(f"the AI took longer than its {self.budget}s time budget", "TIMEOUT")

    async def log(self, stage: str, status: str, message: str, threat: Optional[str] = None,
                  data: Optional[Dict[str, Any]] = None) -> None:
        if not self.run_id:
            return
        async with self.factory() as session:
            run = await session.get(ThreatPipelineRun, self.run_id)
            if run is not None and run.status == svc.RUN_CANCELLED:
                raise svc.RunCancelled()  # an administrator stopped the training
            if run is not None:
                svc.log_step(run, stage, status, message, threat, data)
                await session.commit()

    # ------------------------------------------------------------------ nodes
    async def author(self, state: BuildState) -> BuildState:
        attempt = state.get("attempt", 0) + 1
        threat, surface = state["threat"], state["surface"]
        previous = None
        if state.get("report") and state.get("code"):
            previous = (state["code"], state["report"].get("feedback") or "")
        await self.log("EMULATE", "running", f"Attempt {attempt}: writing {surface.lower()} emulation", threat["key"],
                       {"attempt": attempt, "mode": state["mode"], "surface": surface,
                        "instruction": (state.get("instruction") or "")[:300] or None,
                        "has_feedback": bool(previous), "threat_name": threat.get("name")})
        use_template = state["mode"] == "build" and not state.get("template_tried") and (
            self.runtime is None or (self.template_first and attempt == 1))
        if use_template:
            out = template.build(threat, surface, state["patterns"])
            if out is not None:
                meta = {k: out.get(k) for k in ("name", "description", "rate_per_second", "summary")}
                await self.log("EMULATE", "done", f"Template built from {out['summary'].split(' from ')[-1].split(';')[0]}",
                               threat["key"], {"attempt": attempt, "mode": state["mode"], "surface": surface,
                                               "author": template.AUTHOR, "lines": len(out["code"].splitlines()),
                                               "code_preview": _preview(out["code"]), "summary": meta["summary"]})
                return {"attempt": attempt, "code": out["code"], "meta": meta, "author": template.AUTHOR,
                        "report": None, "template_tried": True}
            state = {**state, "template_tried": True}
            if self.runtime is None:
                exc = agents.AgentError("no AI model is available and no learned detection could be turned into a "
                                        "template probe", "OFFLINE")
                return await self._author_failed(state, attempt, exc)
        try:
            if state["mode"] == "verify" and attempt == 1:
                out = {"code": state["base_code"], "name": "", "description": "", "summary": "Edited by an administrator",
                       "rate_per_second": state.get("meta", {}).get("rate_per_second", 4.0)}
                author = state.get("author") or "user"
            elif self.runtime is None:
                raise agents.AgentError("AI rewrite needs an active AI model (Settings > AI Models)", "OFFLINE")
            elif state["mode"] == "rewrite":
                out = await self._ai(agents.rewrite_emulation(
                    self.runtime, threat, surface, state["patterns"], state["base_code"], state["instruction"] or "",
                    state.get("last_report"), feedback=previous[1] if previous else None))
                author = f"rewrite:{agents.agent_label(self.runtime)}"
            else:
                out = await self._ai(agents.write_emulation(self.runtime, threat, surface, state["patterns"],
                                                            state.get("example"), previous=previous))
                author = f"emulation-engineer:{agents.agent_label(self.runtime)}"
        except agents.AgentError as exc:
            if state["mode"] == "build" and not state.get("template_tried") and state.get("best") is None:
                # the AI failed or ran out of time: fall back to the template instead of giving up
                out = template.build(threat, surface, state["patterns"])
                if out is not None:
                    meta = {k: out.get(k) for k in ("name", "description", "rate_per_second", "summary")}
                    await self.log("EMULATE", "done", f"AI could not write it ({exc}); used the template instead",
                                   threat["key"], {"attempt": attempt, "mode": state["mode"], "surface": surface,
                                                   "author": template.AUTHOR, "lines": len(out["code"].splitlines()),
                                                   "code_preview": _preview(out["code"]), "summary": meta["summary"]})
                    return {"attempt": attempt, "code": out["code"], "meta": meta, "author": template.AUTHOR,
                            "report": None, "template_tried": True}
            return await self._author_failed(state, attempt, exc)
        meta = {k: out.get(k) for k in ("name", "description", "rate_per_second", "summary")}
        await self.log("EMULATE", "done", f"Attempt {attempt}: code written ({len(out['code'].splitlines())} lines)",
                       threat["key"], {"attempt": attempt, "mode": state["mode"], "surface": surface, "author": author,
                                       "lines": len(out["code"].splitlines()), "code_preview": _preview(out["code"]),
                                       "summary": (meta.get("summary") or "")[:300]})
        return {"attempt": attempt, "code": out["code"], "meta": meta, "author": author, "report": None,
                "template_tried": bool(state.get("template_tried"))}

    async def _author_failed(self, state: BuildState, attempt: int, exc: Exception) -> BuildState:
        threat, surface = state["threat"], state["surface"]
        history = state.get("history", []) + [{"attempt": attempt, "author": "agent", "passed": False,
                                               "failure": "agent", "detail": str(exc)}]
        await self.log("EMULATE", "failed", f"Attempt {attempt}: {exc}", threat["key"],
                       {"attempt": attempt, "mode": state["mode"], "surface": surface})
        return {"attempt": attempt, "history": history, "done": True, "template_tried": True,
                "report": {"passed": False, "failure": "agent", "feedback": str(exc), "checks": [
                    {"name": "author", "status": "fail", "detail": str(exc)}]}}

    async def verify_node(self, state: BuildState) -> BuildState:
        threat, surface = state["threat"], state["surface"]
        await self.log("VERIFY", "running", f"Attempt {state['attempt']}: sandbox run and checks", threat["key"],
                       {"attempt": state["attempt"], "surface": surface})
        if self.matcher is None:
            self.matcher = await private_matcher(self.factory)
        judge = None
        skip = "no AI model available to judge"
        if state.get("author") == template.AUTHOR:
            skip = "template replays the learned indicators verbatim (no AI judge needed)"
        elif self.runtime is not None and self._remaining() > 5:
            async def judge(t, s, sample):  # noqa: E306
                return await self._ai(agents.judge(self.runtime, t, s, sample))
        v = await verify(state["code"], surface, threat, self.matcher, judge=judge, judge_skip=skip)
        report = v.to_dict()
        history = state.get("history", []) + [{
            "attempt": state["attempt"], "author": state.get("author"), "summary": (state.get("meta") or {}).get("summary"),
            "passed": v.passed, "failure": v.failure,
            "detail": next((c["detail"] for c in v.checks if c["status"] == "fail"), "all checks passed")}]
        candidate = {"code": state["code"], "meta": state.get("meta") or {}, "author": state.get("author"),
                     "report": report, "sample": v.sample}
        best = state.get("best")
        if best is None or _progress(report) >= _progress(best["report"]):
            best = candidate
        status = "done" if v.passed else "failed"
        msg = "Verified: " + "; ".join(f"{c['name']} {c['status']}" for c in v.checks) if v.passed else \
            f"Attempt {state['attempt']} rejected at {v.failure}: {history[-1]['detail']}"
        await self.log("VERIFY", status, msg, threat["key"], {
            "attempt": state["attempt"], "surface": surface, "passed": v.passed, "failure": v.failure,
            "checks": [{"name": c["name"], "status": c["status"], "detail": str(c.get("detail") or "")[:200]}
                       for c in v.checks],
            "score": {k: report.get("score", {}).get(k) for k in
                      ("records", "attack_records", "threat_recall", "attack_sources", "detected_sources", "false_alarm_rate",
                       "flagged")
                      if k in (report.get("score") or {})},
            "faithfulness": (report.get("faithfulness") or {}).get("score")})
        return {"report": report, "sample": v.sample, "history": history, "done": v.passed, "best": best}

    async def refine(self, state: BuildState) -> BuildState:
        """The emulation is faithful but detections miss it: teach SENTRIX to catch it."""
        threat = state["threat"]
        missed = [r for r in state.get("sample", []) if r.get("threat") and not any(
            d.get("threat_key") == threat["key"] for d in r.get("detections") or [])]
        await self.log("REFINE", "running", "Detections miss the verified attack: writing new detections", threat["key"],
                       {"missed": len(missed)})
        added = 0
        patterns = state["patterns"]
        try:
            drafts = await self._ai(agents.refine_detections(self.runtime, threat, missed))
            accepted, rejected = validate_all(drafts)
            if accepted:
                from app.models.threat_pattern import ThreatPattern

                async with self.factory() as session:
                    stamp = svc.now()
                    run = await session.get(ThreatPipelineRun, self.run_id, with_for_update=True) if self.run_id else None
                    if run is not None and run.status == svc.RUN_CANCELLED:
                        raise svc.RunCancelled()
                    owner = (run.document_id if run is not None else None) or threat.get("first_document_id")
                    for d in accepted:
                        session.add(ThreatPattern(
                            document_id=owner, threat_id=threat["id"], kind=d.kind,
                            name=d.name[:255], pattern=d.pattern, match_field=d.match_field, category=d.category,
                            mitre_technique=d.mitre_technique, severity=d.severity, event_type=d.event_type,
                            threshold_count=d.threshold_count, threshold_window_seconds=d.threshold_window_seconds,
                            rationale=d.rationale, evidence=d.evidence, learned_by=d.learned_by[:32],
                            prior_confidence=d.prior_confidence, status="ACTIVE", created_at=stamp, updated_at=stamp))
                    await session.commit()
                added = len(accepted)
                self.matcher = await private_matcher(self.factory)
                async with self.factory() as session:
                    patterns = await svc.patterns_for(session, threat["id"])
            msg = f"{added} new detection(s) live after validation, {len(rejected)} rejected"
            await self.log("REFINE", "done", msg, threat["key"], {
                "added": added, "rejected": len(rejected), "names": [d.name[:80] for d in accepted][:6]})
            return {"refined": True, "patterns": patterns, "refine_added": added}
        except Exception as exc:  # refinement is best effort: the loop carries on authoring
            logger.warning("Detection refinement failed for %s: %s", threat["key"], exc)
            detail = str(exc) if isinstance(exc, agents.AgentError) else exc.__class__.__name__
            await self.log("REFINE", "failed", f"Could not refine detections: {detail}", threat["key"], {"added": 0})
            return {"refined": True, "refine_added": 0}

    def route(self, state: BuildState) -> str:
        if state.get("done"):
            return "finish"
        report = state.get("report") or {}
        if report.get("failure") == "agent":
            return "finish"
        if self.runtime is not None and self._remaining() < 5:
            return "finish"  # out of time: keep the best attempt for review
        faithful = (report.get("faithfulness") or {}).get("score", 1.0) >= 0.6
        if report.get("failure") == "detection" and self.runtime is not None and not state.get("refined") \
                and faithful and state["threat"].get("kind") == "ATTACK" and state.get("author") != template.AUTHOR:
            return "refine"
        if state["mode"] == "verify" or self.runtime is None:
            return "finish"
        return "author" if state.get("attempt", 0) < self.max_attempts else "finish"

    # ------------------------------------------------------------------ graph
    def graph(self):
        from langgraph.graph import END, START, StateGraph

        g = StateGraph(BuildState)
        g.add_node("author", self.author)
        g.add_node("verify", self.verify_node)
        g.add_node("refine", self.refine)
        g.add_edge(START, "author")
        g.add_conditional_edges("author", lambda s: "finish" if s.get("done") else "verify",
                                {"verify": "verify", "finish": END})
        g.add_conditional_edges("verify", self.route, {"finish": END, "refine": "refine", "author": "author"})
        # New detections: re-verify the same code. None added: verifying again would repeat the result.
        g.add_conditional_edges("refine", lambda s: "verify" if s.get("refine_added") else self.route(s),
                                {"verify": "verify", "author": "author", "finish": END, "refine": "verify"})
        return g.compile()

    async def run(self, threat_id: str, surface: str, mode: str = "build", *, instruction: Optional[str] = None,
                  base: Optional[Emulation] = None, code: Optional[str] = None, user: Optional[str] = None,
                  rate: Optional[float] = None, change_note: str = "") -> Optional[str]:
        async with self.factory() as session:
            threat = await session.get(Threat, threat_id)
            if threat is None:
                return None
            profile = svc.threat_profile(threat)
            patterns = await svc.patterns_for(session, threat_id)
            example = await svc.example_code(session, surface, exclude_threat_id=threat_id)
        state: BuildState = {
            "threat": profile, "surface": surface, "mode": mode, "instruction": instruction,
            "base_code": code if mode == "verify" else (base.code if base else None),
            "last_report": base.verification if base else None, "patterns": patterns, "example": example,
            "attempt": 0, "refined": False, "history": [], "author": f"user:{user}" if user else "user",
            "meta": {"rate_per_second": rate or (base.rate_per_second if base else 4.0)},
        }
        self.deadline = time.monotonic() + self.budget
        final: BuildState = await self.graph().ainvoke(state, {"recursion_limit": 40})
        return await self._persist(threat_id, surface, final, base, change_note or instruction or "")

    async def _persist(self, threat_id: str, surface: str, state: BuildState, base: Optional[Emulation],
                       change_note: str) -> Optional[str]:
        report = dict(state.get("report") or {"passed": False, "failure": "agent"})
        best = state.get("best")
        sample = state.get("sample", [])
        meta = state.get("meta") or {}
        code = state.get("code")
        author = state.get("author")
        if best is not None and not report.get("passed"):
            # Keep the attempt that got furthest (with its own report), not a later one the model broke.
            report, sample, meta, code, author = dict(best["report"]), best["sample"], best["meta"], best["code"], best["author"]
        report["attempts"] = state.get("history", [])
        async with self.factory() as session:
            if self.run_id:
                locked = await session.get(ThreatPipelineRun, self.run_id, with_for_update=True)
                if locked is not None and locked.status == svc.RUN_CANCELLED:
                    raise svc.RunCancelled()
            threat = await session.get(Threat, threat_id)
            if code is None:
                await self._log_in(session, "EMULATE", "failed", report.get("feedback") or "no code produced", threat.key)
                await session.commit()
                return None
            emu = await svc.create_version(
                session, threat, surface, code, author or "agent",
                name=meta.get("name") or (base.name if base else threat.name),
                description=meta.get("description") or (base.description if base else ""),
                rate_per_second=float(meta.get("rate_per_second") or (base.rate_per_second if base else 4.0)),
                change_note=(change_note or meta.get("summary") or "")[:2000], parent_id=base.id if base else None,
                status=EMULATION_VERIFYING)
            svc.apply_verification(emu, report, _jsonable(sample))
            if self.run_id:
                run = await session.get(ThreatPipelineRun, self.run_id)
                if run is not None:
                    summary = dict(run.summary or {})
                    summary["emulation_ids"] = list(dict.fromkeys((summary.get("emulation_ids") or []) + [emu.id]))
                    run.summary = summary
                    if report.get("passed"):
                        svc.log_step(run, "AWAITING_APPROVAL", "waiting",
                                     f"{emu.name} v{emu.version} passed verification: waiting for an administrator's approval",
                                     threat.key, {"emulation_id": emu.id, "version": emu.version, "name": emu.name})
                    else:
                        svc.log_step(run, "VERIFY", "failed",
                                     f"{emu.name} v{emu.version} did not pass verification after "
                                     f"{state.get('attempt', 1)} attempt(s); the best one is saved for review "
                                     f"(you can edit it or ask the AI to rewrite it)", threat.key)
            await session.commit()
            return emu.id

    async def _log_in(self, session, stage, status, message, threat_key):
        if self.run_id:
            run = await session.get(ThreatPipelineRun, self.run_id)
            if run is not None:
                svc.log_step(run, stage, status, message, threat_key)


def _preview(code: str, lines: int = 14) -> str:
    return "\n".join(code.splitlines()[:lines])[:900]


_STAGES = ("agent", "policy", "execution", "telemetry", "detection", "faithfulness")


def _progress(report: Dict[str, Any]) -> tuple:
    """How far an attempt got: passed > later failing check > higher detection recall."""
    if report.get("passed"):
        return (len(_STAGES) + 1, 1.0)
    failure = report.get("failure") or "agent"
    stage = _STAGES.index(failure) if failure in _STAGES else 0
    return (stage, float((report.get("score") or {}).get("threat_recall") or 0.0))


def _jsonable(records: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    import json

    return json.loads(json.dumps(records, default=str))


async def resolve_runtime():
    """The active AI model, or None (offline engine / not configured)."""
    try:
        from app.llm.runtime import resolve_runtime_config

        resolved = await resolve_runtime_config()
        return None if resolved.is_offline else resolved
    except Exception:
        return None


from sqlalchemy import delete as sa_delete  # noqa: E402


def nothing_to_emulate(summary: Dict[str, Any]) -> tuple:
    """Why a training produced no emulation, in words an administrator can act on."""
    analyst = str(summary.get("analyst") or "ok")
    described = list(summary.get("new_threats") or []) + list(summary.get("known_threats") or [])
    if summary.get("threat_ids"):
        return "Nothing new to emulate: every attack in this document already has an approved emulation", "covered"
    if analyst != "ok":
        why = "offline (no AI model was reachable)" if analyst == "offline" else analyst
        return (f"No attack techniques were learned: the Threat Analyst AI was {why}, so only threats SENTRIX "
                "already knows could be matched, and none matched. Check Settings > AI Models, then train the "
                "document again."), "analyst_unavailable"
    if described:
        return (f"The document describes {', '.join(described)}, but no log detection for "
                f"{'it' if len(described) == 1 else 'them'} could be validated, so there is nothing to emulate yet."), \
            "no_detections"
    return "The Threat Analyst found no attack technique in this document, so there is nothing to emulate", "none_found"


async def finish_run(factory, run_id: str) -> None:
    """Set the run's final status from its emulations."""
    from sqlalchemy import select

    async with factory() as session:
        run = await session.get(ThreatPipelineRun, run_id)
        if run is None:
            return
        ids = (run.summary or {}).get("emulation_ids") or []
        if run.status == svc.RUN_CANCELLED:
            # stopped mid-build: drop anything written after the rollback
            if ids:
                await session.execute(sa_delete(Emulation).where(Emulation.id.in_(ids), Emulation.status != "APPROVED"))
                await session.commit()
            return
        statuses = []
        if ids:
            statuses = [s for (s,) in (await session.execute(select(Emulation.status).where(Emulation.id.in_(ids)))).all()]
        if "AWAITING_APPROVAL" in statuses:
            run.status = "AWAITING_APPROVAL"
            run.stage = "AWAITING_APPROVAL"
        elif statuses and all(s == "FAILED" for s in statuses):
            run.status = "FAILED"
        else:
            run.status = "DONE"
            if not ids:
                message, reason = nothing_to_emulate(run.summary or {})
                svc.log_step(run, "PUBLISHED", "done", message, data={"reason": reason})
        run.updated_at = svc.now()
        await session.commit()


async def build_for_run(factory, run_id: str) -> Dict[str, Any]:
    """After training: emulate every attack the document taught that has no emulation yet."""
    from sqlalchemy import select

    from app.models.threat_pattern import ThreatPattern

    runtime = await resolve_runtime()
    async with factory() as session:
        run = await session.get(ThreatPipelineRun, run_id)
        if run is None:
            return {"error": "run not found"}
        threat_ids = set((run.summary or {}).get("threat_ids") or [])
        if run.document_id:
            threat_ids |= {tid for (tid,) in (await session.execute(select(ThreatPattern.threat_id).where(
                ThreatPattern.document_id == run.document_id, ThreatPattern.threat_id.is_not(None)).distinct())).all()}
        targets, skipped = [], []
        for tid in threat_ids:
            t = await session.get(Threat, tid)
            if t is None or t.kind != "ATTACK":
                continue
            # one emulation per threat: skip threats that already have one on any surface
            surfaces = svc.surfaces_of(t)
            if any([await svc.has_live_or_pending(session, tid, s) for s in surfaces]):
                continue
            if not any(p["kind"] != "WATCH" for p in await svc.patterns_for(session, tid)):
                skipped.append(t.key)  # no log detection learned: nothing would catch a simulation
                continue
            targets.append((tid, surfaces[0], t.key))
        if skipped:
            svc.log_step(run, "EMULATE", "done", f"No simulation for {', '.join(skipped)}: no log detection was learned "
                                                 "for it yet, so nothing could catch it")
        svc.log_step(run, "EMULATE", "running" if targets else "done",
                     f"{len(targets)} emulation(s) to build from the learned detections (templates, no AI code)")
        await session.commit()
    builder = Builder(factory, runtime, run_id, template_first=True)
    built = []
    for tid, surface, key in targets:
        try:
            emu_id = await builder.run(tid, surface, "build")
            built.append(emu_id)
        except svc.RunCancelled:
            logger.info("Emulation build for run %s stopped by an administrator", run_id)
            break
        except Exception as exc:  # one threat failing must not stop the others
            logger.exception("Emulation build failed for %s", key)
            try:
                await builder.log("EMULATE", "failed", f"Unexpected error: {exc.__class__.__name__}", key)
            except svc.RunCancelled:
                break
    await finish_run(factory, run_id)
    return {"run_id": run_id, "targets": len(targets), "built": [b for b in built if b]}


async def _guarded(factory, run_id: str, builder: "Builder", key: str, coro) -> Optional[str]:
    try:
        return await coro
    except svc.RunCancelled:
        return None
    except Exception as exc:
        logger.exception("Emulation pipeline failed for %s", key)
        await builder.log("EMULATE", "failed", f"Unexpected error: {exc.__class__.__name__}: {str(exc)[:200]}", key)
        return None


async def edit_for_run(factory, run_id: str, threat_id: str, surface: str, code: str, user: str,
                       rate: Optional[float] = None, change_note: str = "", base_id: Optional[str] = None) -> Dict[str, Any]:
    """An administrator's hand edit: verified once in the sandbox, never rewritten by the AI.
    The AI may still refine detections if the edited code is faithful but goes undetected."""
    runtime = await resolve_runtime()
    async with factory() as session:
        base = await session.get(Emulation, base_id) if base_id else None
        threat = await session.get(Threat, threat_id)
        key = threat.key if threat else threat_id
    builder = Builder(factory, runtime, run_id)
    emu_id = await _guarded(factory, run_id, builder, key, builder.run(
        threat_id, surface, "verify", base=base, code=code, user=user, rate=rate,
        change_note=change_note or "Edited by an administrator"))
    await finish_run(factory, run_id)
    return {"run_id": run_id, "emulation_id": emu_id}


async def rewrite_for_run(factory, run_id: str, emulation_id: str, instruction: str, user: str) -> Dict[str, Any]:
    """AI rewrite from a short instruction: the agent receives the threat profile, detections,
    current code and last results itself."""
    runtime = await resolve_runtime()
    async with factory() as session:
        base = await session.get(Emulation, emulation_id)
        if base is None:
            return {"error": "emulation not found"}
        threat = await session.get(Threat, base.threat_id)
        latest = (await session.execute(_latest_manual_run(emulation_id))).scalar_one_or_none()
        if latest is not None and latest.score:
            base.verification = {**(base.verification or {}), "last_run": {"ok": latest.ok, "error": latest.error,
                                                                            "score": latest.score}}
        session.expunge(base)
    builder = Builder(factory, runtime, run_id)
    if runtime is None:
        await builder.log("EMULATE", "failed", "AI rewrite needs an active AI model (Settings > AI Models)", threat.key)
        await finish_run(factory, run_id)
        return {"run_id": run_id, "error": "no AI model"}
    emu_id = await _guarded(factory, run_id, builder, threat.key, builder.run(
        base.threat_id, base.surface, "rewrite", instruction=instruction, base=base, user=user,
        change_note=f"AI rewrite requested by {user}: {instruction}"))
    await finish_run(factory, run_id)
    return {"run_id": run_id, "emulation_id": emu_id}


async def rebuild_for_run(factory, run_id: str, threat_id: str) -> Dict[str, Any]:
    """Write a fresh emulation for every surface of one threat (an administrator's request)."""
    runtime = await resolve_runtime()
    async with factory() as session:
        threat = await session.get(Threat, threat_id)
        if threat is None:
            return {"error": "threat not found"}
        surfaces, key = svc.surfaces_of(threat)[:1], threat.key  # one emulation per threat
    # Rebuild with AI: AI-written code within the time budget, the template if the AI fails
    builder = Builder(factory, runtime, run_id)
    built = []
    for surface in surfaces:
        built.append(await _guarded(factory, run_id, builder, key, builder.run(threat_id, surface, "build",
                                                                              change_note="Rebuilt on request")))
    await finish_run(factory, run_id)
    return {"run_id": run_id, "built": [b for b in built if b]}


def _latest_manual_run(emulation_id: str):
    from sqlalchemy import select

    from app.models.threat import EmulationRun

    return select(EmulationRun).where(EmulationRun.emulation_id == emulation_id).order_by(
        EmulationRun.created_at.desc()).limit(1)
