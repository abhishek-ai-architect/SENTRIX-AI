"""Live AI investigation stream: progress events, grounded report, persistence and the AI/offline paths."""
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from app.agents import live

T0 = datetime(2026, 12, 23, 10, 0, tzinfo=timezone.utc)


def _incident():
    return SimpleNamespace(id="INC-2026-0001", title="Remote Code Execution via Unsafe Shell from 203.0.113.34",
                           description="RCE attempts", severity="CRITICAL", attack_category="EXECUTION",
                           mitre_technique="T1059.001", source_ip="203.0.113.34", destination_ip="10.0.3.50",
                           triage_summary=None, created_at=T0, updated_at=T0)


def _events():
    out = []
    for i in range(4):
        out.append(SimpleNamespace(
            id=f"e{i}", timestamp=T0 + timedelta(seconds=10 * i), created_at=T0, severity="CRITICAL",
            source_ip="203.0.113.34", destination_ip="10.0.3.50", signature_name="Learned detection: RCE",
            payload_json={"path": "/api/ping", "query": "host=1;cat /etc/passwd", "method": "GET", "status_code": 500,
                          "user_agent": "curl/8.5", "detail": "RCE matched ';cat /etc/passwd'", "aggregated_records": 5,
                          "learned_detections": [{"pattern_id": "p1", "name": "Shell metacharacters in parameter",
                                                  "kind": "SIGNATURE", "confidence": 0.9, "matched": ";cat /etc/passwd",
                                                  "mitre_technique": "T1059.001"}]}))
    return out


def test_context_is_grounded_in_the_telemetry():
    ctx = live.build_context(_incident(), _events())
    assert ctx["attacker_ip"] == "203.0.113.34"
    assert ctx["events"] == 4 and ctx["records"] == 20
    assert ctx["duration_seconds"] == 30
    assert ctx["top_paths"][0] == {"path": "/api/ping?host=1;cat /etc/passwd", "count": 4}
    assert ctx["learned_detections"][0]["events"] == 4
    assert ctx["geo"]["simulated"] is True and ctx["geo"]["country"]
    kinds = {i["type"] for i in ctx["indicators"]}
    assert {"IP address", "Request", "User agent", "Signature"} <= kinds


def _patch_pipeline(monkeypatch, saved, *, offline=True, report_json=None):
    inc, evs = _incident(), _events()
    run = SimpleNamespace(id="run_test")

    async def prepare(db, incident_id):
        return inc, evs, run, {"incident_id": inc.id, "incident_title": inc.title, "events": [], "model_used": "test/model"}

    async def persist(db, agent_run, incident, final_state, start, extra_output=None):
        saved.update(state=final_state, extra=extra_output)

    async def fail(*a, **k):
        saved["failed"] = True

    async def triage(state):
        return {**state, "triage_result": {"severity": "CRITICAL", "mitre_technique_id": "T1059.001",
                                           "confidence_score": 0.93, "triage_summary": "Command injection on /api/ping."}}

    async def investigate(state):
        return {**state, "rag_context": [{"title": "MITRE T1059"}],
                "investigation_result": {"hypotheses": [{"title": "Shell injection via ping host", "confidence": 0.9}],
                                         "identified_gaps": ["No EDR telemetry from the web host"]}}

    async def respond(state):
        return {**state, "response_plan": {"containment_steps": [{"step": 1, "action": "SIMULATED_FIREWALL_BLOCK",
                                                                  "target": "203.0.113.34", "description": "Block the source",
                                                                  "requires_human_approval": True}]}}

    from app.agents.service import AgentService
    monkeypatch.setattr(AgentService, "prepare_investigation", staticmethod(prepare))
    monkeypatch.setattr(AgentService, "persist_investigation", staticmethod(persist))
    monkeypatch.setattr(AgentService, "fail_investigation", staticmethod(fail))
    monkeypatch.setattr(live, "triage_agent_node", triage)
    monkeypatch.setattr(live, "investigation_agent_node", investigate)
    monkeypatch.setattr(live, "response_recommendation_agent_node", respond)

    async def runtime():
        return SimpleNamespace(is_offline=offline)
    monkeypatch.setattr("app.llm.runtime.resolve_runtime_config", runtime)

    async def generate(system, user, **kw):
        assert "203.0.113.34" in user  # the attack context reaches the model
        return report_json
    monkeypatch.setattr(live.LLMClient, "generate_response", staticmethod(generate))


async def _collect(db=None):
    return [e async for e in live.investigate_stream(db, "INC-2026-0001")]


async def test_stream_reports_progress_then_a_full_report_offline(monkeypatch):
    saved = {}
    _patch_pipeline(monkeypatch, saved, offline=True)
    events = await _collect()
    types = [e["type"] for e in events]
    assert types[0] == "start" and types[-1] == "done" and "report" in types
    assert events[0]["model"] == "test/model"
    done_steps = [e["id"] for e in events if e["type"] == "step" and e["status"] == "done"]
    assert done_steps == ["context", "triage", "knowledge", "investigate", "response", "report"]
    thoughts = [e["text"] for e in events if e["type"] == "thought"]
    assert any("203.0.113.34" in t for t in thoughts)
    assert any("Hypothesis: Shell injection" in t for t in thoughts)

    report = next(e["report"] for e in events if e["type"] == "report")
    assert report["engine"] == "heuristic"
    assert "203.0.113.34" in report["executive_summary"] and "T1059.001" in report["executive_summary"]
    assert report["response"]["requires_human_approval"] is True
    assert report["response"]["containment_steps"][0]["target"] == "203.0.113.34"
    assert report["attacker"]["geo"]["country"] and report["recommendations"]
    assert saved["extra"]["report"]["incident_id"] == "INC-2026-0001"
    assert saved["state"]["response_plan"]


async def test_the_configured_model_writes_the_report_when_available(monkeypatch):
    saved = {}
    ai = ('{"executive_summary": "AI summary", "attack_narrative": "AI narrative", "impact": "AI impact", '
          '"root_cause": "AI root cause", "recommendations": ["Patch the ping endpoint (requires human approval)."], "confidence": 0.91}')
    _patch_pipeline(monkeypatch, saved, offline=False, report_json=ai)
    report = next(e["report"] for e in await _collect() if e["type"] == "report")
    assert report["engine"] == "ai" and report["executive_summary"] == "AI summary"
    assert report["recommendations"] == ["Patch the ping endpoint"] and report["confidence"] == 0.91


async def test_an_incomplete_model_answer_falls_back_to_the_grounded_report(monkeypatch):
    saved = {}
    _patch_pipeline(monkeypatch, saved, offline=False, report_json='{"severity": "HIGH"}')
    report = next(e["report"] for e in await _collect() if e["type"] == "report")
    assert report["engine"] == "heuristic" and "203.0.113.34" in report["executive_summary"]


async def test_a_failing_agent_ends_the_stream_with_an_error(monkeypatch):
    saved = {}
    _patch_pipeline(monkeypatch, saved)

    async def boom(state):
        raise RuntimeError("provider exploded")
    monkeypatch.setattr(live, "investigation_agent_node", boom)

    class _Db:
        async def rollback(self):
            pass
    events = await _collect(_Db())
    assert events[-1]["type"] == "error" and saved.get("failed")
