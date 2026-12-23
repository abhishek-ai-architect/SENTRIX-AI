"""Threat Emulation Lab: sandbox policy and isolation, verification, offline templates, agent
output parsing and the build loop.

The database test runs only when TEST_DATABASE_URL points at a disposable Postgres database
(migrated to head): it builds, verifies and approves an emulation through the real pipeline.
"""
import json
import re
import os
import textwrap

import pytest

from app.core.config import settings
from app.emulation import agents
from app.emulation.pipeline import Builder
from app.emulation.sandbox import policy
from app.emulation.verify import verify
from app.learning.extractor import extract_patterns
from app.learning.matcher import PatternMatcher
from app.learning.validation import validate_all
from app.threats.catalog import Catalog, current
from tests.emulation_support import SEED_EMULATIONS, profile, run_raw


@pytest.fixture(autouse=True)
def local_sandbox(monkeypatch):
    monkeypatch.setattr(settings, "SANDBOX_URL", "")
    monkeypatch.setattr(settings, "SANDBOX_ALLOW_LOCAL", True)


def catalogue_matcher():
    """What SENTRIX learns from a one-line document per catalogue threat."""
    rows = []
    for n, c in enumerate(current().detectable):
        text = f"{c.label}. " + c.triggers.replace("\\", " ").replace("|", " ")
        accepted, _ = validate_all(extract_patterns(c.label, text))
        rows += [{**d.__dict__, "id": f"c{n}-{i}", "status": "ACTIVE", "true_positives": 0, "false_positives": 0}
                 for i, d in enumerate(accepted)]
    m = PatternMatcher()
    m.load(rows)
    return m


GOOD = textwrap.dedent('''
    def generate(ctx):
        for i in range(ctx.count):
            yield ctx.web("GET", "/api/products", query="id=1' union select null--", status=403,
                          client_ip=ctx.attacker_ip(0), user_agent=ctx.user_agent("scanner"),
                          message="WAF blocked SQL injection signature", signature="UNION probe")
''')


# ------------------------------------------------------------------------------ policy
@pytest.mark.parametrize("code, reason", [
    ("import os\ndef generate(ctx):\n    yield 1\n", "import"),
    ("def generate(ctx):\n    yield ().__class__\n", "_"),
    ("def generate(ctx):\n    yield open('/etc/passwd').read()\n", "open"),
    ("def generate(ctx):\n    yield eval('1')\n", "eval"),
    ("def generate(ctx):\n    yield __import__('os')\n", "__"),
    ("def generate(ctx):\n    yield getattr(ctx, 'rng')\n", "getattr"),
    ("class X:\n    pass\ndef generate(ctx):\n    yield 1\n", "class"),
    ("def make(ctx):\n    yield 1\n", "generate"),
    ("from subprocess import run\ndef generate(ctx):\n    yield 1\n", "import"),
])
def test_policy_rejects_escapes_before_anything_runs(code, reason):
    verdict = policy.check(code)
    assert not verdict.ok and reason.lower() in verdict.message().lower(), verdict.message()


def test_policy_accepts_sdk_code_and_allowed_imports():
    assert policy.check("import random, base64\nfrom urllib.parse import quote\n" + GOOD).ok


# ------------------------------------------------------------------------------ sandbox child
def test_child_runs_code_and_captures_prints():
    out = run_raw("def generate(ctx):\n    print('hello', ctx.count)\n    for i in range(ctx.count):\n"
                  "        yield ctx.benign()\n", count=5)
    assert out["ok"] and len(out["records"]) == 5 and out["logs"] == ["hello 5"]


@pytest.mark.parametrize("body, kind", [
    ("    x = []\n    while True:\n        x.append('a' * 10_000_000)\n", None),   # memory limit
    ("    while True:\n        pass\n", None),                                    # CPU limit / timeout
    ("    yield 1 / 0\n", "ZeroDivisionError"),
])
def test_child_contains_runaway_and_failing_code(body, kind):
    out = run_raw("def generate(ctx):\n" + body + "    yield ctx.benign()\n", count=3)
    assert not out["ok"]
    if kind:
        assert out["kind"] == kind and out["line"] == 2


def test_runtime_import_escape_is_blocked_inside_the_child():
    # Even if the static policy were bypassed, the child's import hook refuses non-allowed modules.
    import json as _json

    from app.emulation.runner import _local_run

    code = "def generate(ctx):\n    yield __builtins__['__import__']('os')\n"
    out = _local_run(_json.dumps({"code": code, "count": 1, "seed": 1, "surface": "web"}).encode())
    assert not out["ok"]


# ------------------------------------------------------------------------------ verification
@pytest.mark.asyncio
@pytest.mark.parametrize("key, surface", sorted(SEED_EMULATIONS))
async def test_every_seed_emulation_passes_verification(key, surface):
    report = await verify(SEED_EMULATIONS[(key, surface)]["code"], surface, profile(key), catalogue_matcher())
    assert report.passed, (report.failure, report.checks)
    assert [c["name"] for c in report.checks] == ["policy", "execution", "telemetry", "detection", "faithfulness"]


@pytest.mark.asyncio
async def test_verification_reports_why_an_emulation_fails():
    sqli = profile("SQL_INJECTION")
    undetected = await verify(GOOD, "WEB", sqli, PatternMatcher())
    assert not undetected.passed and undetected.failure == "detection"
    assert "recall 0%" in undetected.feedback and "Examples of missed records" in undetected.feedback

    wrong_surface = await verify(GOOD, "EVENT", sqli, catalogue_matcher())
    assert wrong_surface.failure == "telemetry" and "surface is event" in wrong_surface.feedback

    crash = await verify("def generate(ctx):\n    yield ctx.web('GET', 1/0)\n", "WEB", sqli, catalogue_matcher())
    assert crash.failure == "execution" and "ZeroDivisionError" in crash.feedback

    escape = await verify("def generate(ctx):\n    yield ().__class__\n", "WEB", sqli, catalogue_matcher())
    assert escape.failure == "policy"

    async def strict_judge(threat, surface, sample):
        return {"score": 0.2, "issues": ["records do not show the described procedure"]}

    judged = await verify(GOOD, "WEB", sqli, catalogue_matcher(), judge=strict_judge)
    assert judged.failure == "faithfulness" and "procedure" in judged.feedback


@pytest.mark.asyncio
async def test_offline_template_emulates_a_newly_learned_threat():
    """No AI model: the template still reproduces a learned threat from its indicators."""
    threat = {**profile("SQL_INJECTION"), "key": "LDAP_INJECTION", "name": "LDAP injection",
              "event_type": "LDAP_INJECTION", "category": "INITIAL_ACCESS", "mitre_technique": "T1190",
              "observables": {"web": {"methods": ["GET"], "paths": ["/api/directory/search"],
                                      "query_examples": ["user=*)(uid=*))(|(uid=*"], "status_codes": [400, 403]}}}
    learned = Catalog.build([{"key": "LDAP_INJECTION", "name": "LDAP injection", "kind": "ATTACK",
                              "category": "INITIAL_ACCESS", "mitre_technique": "T1190", "severity": "HIGH",
                              "event_type": "LDAP_INJECTION", "triggers": [r"ldap[\s-]+injection"]}])
    doc = ("LDAP injection research. LDAP injection appends `*)(uid=*))(|(uid=*` to directory search "
           "filters to bypass authentication.")
    drafts, _ = validate_all(extract_patterns("LDAP injection", doc, catalog=learned))
    assert drafts and all(d.threat_key == "LDAP_INJECTION" for d in drafts)
    patterns = [{"kind": d.kind, "name": d.name, "pattern": d.pattern, "match_field": d.match_field} for d in drafts]
    out = agents.offline_emulation(threat, "WEB", patterns)
    assert out is not None and policy.check(out["code"]).ok
    m = PatternMatcher()
    m.load([{**d.__dict__, "id": f"l{i}", "status": "ACTIVE", "true_positives": 0, "false_positives": 0}
            for i, d in enumerate(drafts)])
    report = await verify(out["code"], "WEB", threat, m)
    assert report.passed, (report.failure, report.checks)


# ------------------------------------------------------------------------------ agent output
def test_threat_analyst_output_is_validated():
    catalog = current()
    found = agents.parse_discovery({"threats": [
        {"name": "Server-side request forgery", "category": "initial access", "mitre_technique": "t1190",
         "severity": "high", "event_type": "WEB_EXPLOIT", "surfaces": ["WEB", "PRINTER"],
         "triggers": [r"\bssrf\b", "(a+)+", "["], "evidence": ["SSRF abuses URL fetchers."],
         "observables": {"web": {"paths": ["/api/fetch"] * 50}}},
        {"name": "SQL injection", "existing_key": "SQL_INJECTION", "evidence": ["UNION SELECT"]},
        "junk",
    ]}, catalog)
    ssrf, known = found
    assert known == {"existing_key": "SQL_INJECTION", "evidence": ["UNION SELECT"]}
    assert ssrf["key"] == "SERVER_SIDE_REQUEST_FORGERY" and ssrf["category"] == "INITIAL_ACCESS"
    assert ssrf["mitre_technique"] == "T1190" and ssrf["surfaces"] == ["WEB"]
    assert ssrf["triggers"] == [r"\bssrf\b"]  # catastrophic and invalid regexes dropped
    assert len(ssrf["observables"]["web"]["paths"]) == 20  # agent data is bounded


def test_threat_analyst_does_not_learn_a_renamed_known_threat_twice():
    catalog = Catalog.build([
        {"key": "REMOTE_CODE_EXECUTION_RCE_VIA_UNSAFE_INPUT_HANDLING", "kind": "ATTACK", "triggers": ["rce"],
         "name": "Remote Code Execution (RCE) via unsafe input handling", "mitre_technique": "T1059.001",
         "category": "EXECUTION", "severity": "CRITICAL", "event_type": "RCE"},
        {"key": "CREDENTIAL_STUFFING", "name": "Brute force / credential stuffing", "kind": "ATTACK",
         "mitre_technique": "T1110.004", "category": "CREDENTIAL_ACCESS", "severity": "HIGH",
         "event_type": "AUTH_FAILURE", "triggers": ["stuffing"]},
        {"key": "SQL_INJECTION", "name": "SQL injection", "kind": "ATTACK", "mitre_technique": "T1190",
         "category": "INITIAL_ACCESS", "severity": "HIGH", "event_type": "WEB_EXPLOIT", "triggers": ["sqli"]},
    ])
    found = agents.parse_discovery({"threats": [
        {"name": "Remote Code Execution via Unsafe Shell", "mitre_technique": "T1059.001", "evidence": ["a"]},
        {"name": "RCE through deserialization", "mitre_technique": "T1059", "evidence": ["b"]},
        {"name": "Credential Stuffing Attacks", "mitre_technique": "T1110", "evidence": ["c"]},
        {"name": "LDAP Injection", "mitre_technique": "T1190", "evidence": ["d"]},
        {"name": "LDAP injection via login form", "mitre_technique": "T1190", "evidence": ["e"]},
    ]}, catalog)
    assert found[0] == {"existing_key": "REMOTE_CODE_EXECUTION_RCE_VIA_UNSAFE_INPUT_HANDLING", "evidence": ["a"]}
    assert found[1] == {"existing_key": "CREDENTIAL_STUFFING", "evidence": ["c"]}
    assert len(found) == 3  # a second RCE variant adds no entry; the LDAP twin is merged into one new threat
    assert found[2]["key"] == "LDAP_INJECTION" and found[2]["evidence"] == ["d", "e"]


def test_judge_sees_every_stage_of_a_multi_stage_attack():
    def ev(sig, event, attack=True):
        return {"event_type": "AUTH_FAILURE", "signature_name": sig, "source_ip": "198.51.100.7",
                "payload_json": json.dumps({"event": event, "session_id": "s-1", "user": "u" * 40, "pad": "x" * 600}),
                "threat": {"scenario": "ATO"} if attack else None, "detections": [{"x": 1}]}
    records = [ev("auth failure", "auth.login_failed") for _ in range(78)]
    records += [ev("auth success", "auth.login_success"), ev("settings changed", "account.security_settings_changed")]
    overview, sample = agents.judge_view(records)
    assert "records 1-78 (78x)" in overview and "record 79" in overview and "record 80" in overview
    assert len(sample) == 20 and any(s.startswith("#79: ") for s in sample) and any(s.startswith("#80: ") for s in sample)
    assert '"event": "auth.login_success"' in next(s for s in sample if s.startswith("#79: "))  # payload kept readable
    assert "detections" not in sample[0]


@pytest.mark.asyncio
async def test_benign_follows_the_event_surface():
    from app.emulation.runner import run_code
    code = "def generate(ctx):\n    for i in range(ctx.count):\n        yield ctx.benign()\n"
    out = await run_code(code, "EVENT", count=5, seed=1)
    assert out.ok and {r["kind"] for r in out.records} == {"event"} and not any(r["attack"] for r in out.records)


@pytest.mark.asyncio
async def test_records_past_the_count_fail_with_a_reason():
    code = ("def generate(ctx):\n    for i in range(ctx.count):\n        yield ctx.benign()\n"
            "    yield ctx.event('AUTH_SUCCESS', '198.51.100.1', '10.0.1.2', signature='login success')\n")
    v = await verify(code, "EVENT", {"key": "ATO", "name": "ATO", "kind": "ATTACK"}, PatternMatcher())
    assert v.failure == "execution" and any("the last 1 were discarded" in c["detail"] for c in v.checks)
    assert "Budget ctx.count across every stage" in v.feedback


def test_emulation_engineer_output_is_normalised():
    out = agents._parse_engineer({"code": "```python\n" + GOOD + "```", "rate_per_second": 500}, "WEB")
    assert out["code"].startswith("def generate") and out["rate_per_second"] == 20.0
    with pytest.raises(agents.AgentError):
        agents._parse_engineer({"code": "print('no generate')"}, "WEB")


# ------------------------------------------------------------------------------ build loop
def test_build_loop_routing():
    attack = {"kind": "ATTACK"}
    b = Builder(factory=None, runtime=object())
    b.max_attempts = 3
    base = {"threat": attack, "mode": "build", "attempt": 1, "refined": False}
    assert b.route({**base, "done": True}) == "finish"
    assert b.route({**base, "report": {"failure": "execution"}}) == "author"
    assert b.route({**base, "attempt": 3, "report": {"failure": "execution"}}) == "finish"
    # Faithful but undetected: teach SENTRIX to detect it once, then go back to authoring.
    assert b.route({**base, "report": {"failure": "detection"}}) == "refine"
    assert b.route({**base, "refined": True, "report": {"failure": "detection"}}) == "author"
    # An administrator's hand edit is verified once, never rewritten by the AI.
    assert b.route({**base, "mode": "verify", "refined": True, "report": {"failure": "execution"}}) == "finish"
    # Offline: no retries, no refinement.
    offline = Builder(factory=None, runtime=None)
    assert offline.route({**base, "report": {"failure": "detection"}}) == "finish"


def test_lab_endpoints_are_registered():
    from app.main import app

    paths = app.openapi()["paths"]
    for path, method in (("/api/v1/threats", "get"), ("/api/v1/threats/{threat_id}", "get"),
                         ("/api/v1/threats/pipeline-runs", "get"), ("/api/v1/emulations/{emulation_id}/run", "post"),
                         ("/api/v1/emulations/{emulation_id}/rewrite", "post"),
                         ("/api/v1/emulations/{emulation_id}/approve", "post"),
                         ("/api/v1/emulations/{emulation_id}/reject", "post"),
                         ("/api/v1/threats/{threat_id}/emulations", "post"),
                         ("/api/v1/threats/{threat_id}/rebuild", "post")):
        assert method in paths[path], path


# ------------------------------------------------------------------------------ database flow
DB_URL = os.environ.get("TEST_DATABASE_URL")


@pytest.mark.skipif(not DB_URL, reason="TEST_DATABASE_URL not set (needs a disposable, migrated Postgres database)")
@pytest.mark.asyncio
async def test_rewrite_is_verified_then_waits_for_approval_and_approval_retires_the_old_version(monkeypatch):
    from sqlalchemy import select
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    from app.emulation import pipeline
    from app.emulation import service as svc
    from app.learning.store import link_unlinked_patterns
    from app.models.threat import Emulation, Threat, ThreatPipelineRun

    engine = create_async_engine(DB_URL, poolclass=NullPool)
    factory = async_sessionmaker(bind=engine, expire_on_commit=False)
    try:
        async with factory() as s:
            await svc.seed_catalog(s)
        async with factory() as s:
            await link_unlinked_patterns(s)  # as bootstrap does after the migration
            await s.commit()
        async with factory() as s:
            threat = (await s.execute(select(Threat).where(Threat.key == "SQL_INJECTION"))).scalar_one()
            seed = (await s.execute(select(Emulation).where(Emulation.threat_id == threat.id,
                                                            Emulation.surface == "WEB",
                                                            Emulation.status == "APPROVED"))).scalar_one()
            run = await svc.new_run(s, "REWRITE", threat_id=threat.id)
            await s.commit()

        calls = []

        async def fake_rewrite(runtime, threat, surface, patterns, current_code, instruction, last_report, feedback=None):
            calls.append({"instruction": instruction, "has_code": bool(current_code), "feedback": feedback,
                          "threat": threat["key"]})
            code = "def generate(ctx):\n    yield 1/0\n" if len(calls) == 1 else GOOD
            return {"code": code, "name": "SQLi probes", "description": "", "rate_per_second": 4, "summary": "ok"}

        async def runtime():
            return object()

        async def no_judge(*a, **k):
            return {"score": 0.9, "issues": []}

        monkeypatch.setattr(pipeline.agents, "rewrite_emulation", fake_rewrite)
        monkeypatch.setattr(pipeline.agents, "judge", no_judge)

        async def no_refine(*a, **k):
            raise AssertionError("detections already catch the rewrite")

        monkeypatch.setattr(pipeline.agents, "refine_detections", no_refine)
        monkeypatch.setattr(pipeline.agents, "agent_label", lambda r: "test-model")
        monkeypatch.setattr(pipeline, "resolve_runtime", runtime)

        result = await pipeline.rewrite_for_run(factory, run.id, seed.id, "use more UNION payloads", "admin")
        # The admin's short instruction plus context the agent got by itself; a failed attempt was retried
        # with the verifier's feedback.
        assert calls[0] == {"instruction": "use more UNION payloads", "has_code": True, "feedback": None,
                            "threat": "SQL_INJECTION"}
        assert "ZeroDivisionError" in calls[1]["feedback"]
        async with factory() as s:
            new = await s.get(Emulation, result["emulation_id"])
            assert new.status == "AWAITING_APPROVAL" and new.parent_id == seed.id
            assert [a["passed"] for a in new.verification["attempts"]] == [False, True]
            assert (await s.get(ThreatPipelineRun, run.id)).status == "AWAITING_APPROVAL"
            assert (await s.get(Emulation, seed.id)).status == "APPROVED"  # still live until approval

            await svc.approve(s, new, "admin", "looks right")
            await s.commit()
            assert (await s.get(Emulation, seed.id)).status == "RETIRED"
            assert (await s.get(ThreatPipelineRun, run.id)).status == "DONE"
            with pytest.raises(ValueError):
                await svc.approve(s, new, "admin")  # already approved

            # Leave the database as it was: the seed version live again.
            seed_row = await s.get(Emulation, seed.id)
            seed_row.status = "APPROVED"
            await s.delete(new)
            await s.delete(await s.get(ThreatPipelineRun, run.id))
            await s.commit()
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_agent_call_retries_once_when_the_reply_is_cut_off(monkeypatch):
    import app.llm.runtime as rt

    replies = ['{"threats": [{"name": "LDAP inj', '{"threats": []}']
    seen = []

    async def fake_complete(runtime, messages, **kw):
        seen.append((messages, kw["max_tokens"]))
        return replies[len(seen) - 1], {}

    monkeypatch.setattr(rt, "complete", fake_complete)
    monkeypatch.setattr(rt, "breaker_open", lambda r: False)
    assert await agents._json_call(object(), "system", "user", max_tokens=1000) == {"threats": []}
    assert seen[1][1] == 1500 and "ONLY the JSON object" in seen[1][0][-1]["content"]

    replies[:] = ["not json", "still not json"]
    seen.clear()
    with pytest.raises(agents.AgentError, match="no JSON object"):
        await agents._json_call(object(), "system", "user")


@pytest.mark.asyncio
async def test_build_loop_keeps_the_best_attempt_and_does_not_reverify_unchanged_code(monkeypatch):
    """Real LangGraph loop with fake agents: attempt 1 is faithful but undetected, refinement
    fails (so the same code is not verified again), attempt 2 is worse; attempt 1 is kept."""
    from app.emulation import pipeline

    calls = {"write": 0, "verify": 0}
    codes = [GOOD, "def generate(ctx):\n    for i in range(ctx.count):\n        yield ctx.event('X_EVENT')\n"]

    async def fake_write(runtime, threat, surface, patterns, example, previous=None):
        calls["write"] += 1
        return {"code": codes[calls["write"] - 1], "name": "n", "description": "", "rate_per_second": 4, "summary": "s"}

    async def failing_refine(*a, **k):
        raise agents.AgentError("the model returned no JSON object", "BAD_OUTPUT")

    real_verify = pipeline.verify

    async def counting_verify(*a, **k):
        calls["verify"] += 1
        return await real_verify(*a, **k)

    monkeypatch.setattr(pipeline.agents, "write_emulation", fake_write)
    monkeypatch.setattr(pipeline.agents, "refine_detections", failing_refine)
    monkeypatch.setattr(pipeline.agents, "agent_label", lambda r: "test")
    monkeypatch.setattr(pipeline, "verify", counting_verify)
    b = Builder(factory=None, runtime=object())
    b.max_attempts = 2
    b.matcher = PatternMatcher()  # nothing learned: the faithful attempt goes undetected

    async def no_judge(*a, **k):
        return {"score": 0.9}

    monkeypatch.setattr(pipeline.agents, "judge", no_judge)
    final = await b.graph().ainvoke({"threat": profile("SQL_INJECTION"), "surface": "WEB", "mode": "build",
                                     "patterns": [], "attempt": 0, "refined": False, "history": []})
    assert calls == {"write": 2, "verify": 2}  # no second verification of unchanged code after refine failed
    assert [h["failure"] for h in final["history"]] == ["detection", "execution"]
    assert final["best"]["code"] == GOOD and final["best"]["report"]["failure"] == "detection"


def test_a_run_without_emulations_says_why():
    from app.emulation.pipeline import nothing_to_emulate

    assert nothing_to_emulate({"threat_ids": ["t1"]})[1] == "covered"
    msg, reason = nothing_to_emulate({"analyst": "offline", "new_threats": [], "known_threats": []})
    assert reason == "analyst_unavailable" and "Settings > AI Models" in msg
    msg, reason = nothing_to_emulate({"analyst": "unavailable: rate limit", "known_threats": []})
    assert reason == "analyst_unavailable" and "rate limit" in msg
    msg, reason = nothing_to_emulate({"analyst": "ok", "known_threats": ["PHISHING", "DDOS"]})
    assert reason == "no_detections" and "PHISHING, DDOS" in msg
    assert nothing_to_emulate({"analyst": "ok"})[1] == "none_found"


# ------------------------------------------------------------------------------ template-first
def test_regex_examples_are_strings_the_regex_matches():
    from app.emulation.template import example_for

    for rx in (r"union\s+select", r"(?:sleep|benchmark)\(\d+\)", r"\.\./(?:etc|windows)/", r"[<]script\b",
               r"^401 post /api/auth/login", r"or\s+1=1", r"sqlmap|nikto", r"\bwget\s+http[s]?://\S+"):
        ex = example_for(rx)
        assert ex is not None and re.search(rx, ex, re.IGNORECASE), rx
    assert example_for(r"(a)\1") is None  # back-references are not generated


def _learned(threat_key, name, doc, triggers=None, event_type="WEB_EXPLOIT"):
    """What SENTRIX learns from a document: a new threat (triggers given) or a catalogue one."""
    learned = Catalog.build([{"key": threat_key, "name": name, "kind": "ATTACK", "category": "INITIAL_ACCESS",
                              "mitre_technique": "T1190", "severity": "HIGH", "event_type": event_type,
                              "triggers": triggers}]) if triggers else None
    drafts, _ = validate_all(extract_patterns(name, doc, catalog=learned) if learned else extract_patterns(name, doc))
    assert drafts
    rows = [{**d.__dict__, "id": f"p{i}", "status": "ACTIVE", "true_positives": 0, "false_positives": 0}
            for i, d in enumerate(drafts)]
    m = PatternMatcher()
    m.load(rows)
    return rows, m


@pytest.mark.asyncio
async def test_template_built_from_learned_detections_passes_verification_without_ai():
    from app.emulation import template

    rows, m = _learned("LDAP_INJECTION", "LDAP injection",
                       "LDAP injection research. LDAP injection appends `*)(uid=*))(|(uid=*` to directory search "
                       "filters. Look for requests containing `)(objectclass=*` in the query.",
                       [r"ldap[\s-]+injection"], "LDAP_INJECTION")
    threat = {**profile("SQL_INJECTION"), "key": "LDAP_INJECTION", "name": "LDAP injection",
              "event_type": "LDAP_INJECTION", "observables": {"web": {"paths": ["/api/directory/search"]}}}
    out = template.build(threat, "WEB", rows)
    assert out is not None and policy.check(out["code"]).ok and "no AI-written code" in out["summary"]
    report = await verify(out["code"], "WEB", threat, m, judge_skip="template")
    assert report.passed, (report.failure, report.checks)


@pytest.mark.asyncio
async def test_training_builds_the_template_first_and_never_calls_the_ai(monkeypatch):
    from app.emulation import pipeline

    async def no_ai(*a, **k):
        raise AssertionError("training must not ask the AI to write code when a template can be built")

    for name in ("write_emulation", "judge", "refine_detections"):
        monkeypatch.setattr(pipeline.agents, name, no_ai)
    rows, m = _learned("SQL_INJECTION", "SQL injection",
                       "Attackers use SQL injection (UNION SELECT, OR 1=1, SLEEP) against web APIs. "
                       "Tools such as sqlmap automate SQL injection.")
    b = Builder(factory=None, runtime=object(), template_first=True)
    b.matcher = m
    b.deadline = None
    final = await b.graph().ainvoke({"threat": profile("SQL_INJECTION"), "surface": "WEB", "mode": "build",
                                     "patterns": rows, "attempt": 0, "refined": False, "history": []})
    assert final["author"] == "template" and final["report"]["passed"], final.get("report")
    assert final["attempt"] == 1


@pytest.mark.asyncio
async def test_rebuild_with_ai_falls_back_to_the_template_when_the_ai_runs_out_of_time(monkeypatch):
    import asyncio

    from app.emulation import pipeline

    async def slow_write(*a, **k):
        await asyncio.sleep(30)

    monkeypatch.setattr(pipeline.agents, "write_emulation", slow_write)
    monkeypatch.setattr(pipeline.agents, "agent_label", lambda r: "test")
    rows, m = _learned("SQL_INJECTION", "SQL injection",
                       "Attackers use SQL injection (UNION SELECT, OR 1=1, SLEEP) against web APIs. "
                       "Tools such as sqlmap automate SQL injection.")
    b = Builder(factory=None, runtime=object())  # an administrator's Rebuild with AI
    b.matcher = m
    b.budget = 10
    import time as _t
    b.deadline = _t.monotonic() + 6  # the AI gets ~1 s before the 5 s safety margin
    started = _t.monotonic()
    final = await b.graph().ainvoke({"threat": profile("SQL_INJECTION"), "surface": "WEB", "mode": "build",
                                     "patterns": rows, "attempt": 0, "refined": False, "history": []})
    assert _t.monotonic() - started < 8
    assert final["author"] == "template" and final["report"]["passed"]


@pytest.mark.skipif(not DB_URL, reason="TEST_DATABASE_URL not set (needs a disposable, migrated Postgres database)")
@pytest.mark.asyncio
async def test_a_training_run_closes_once_its_last_emulation_is_approved():
    """Production sessions do not autoflush: the last approval must still close the run."""
    from sqlalchemy import select
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    from app.emulation import service as svc
    from app.models.threat import Emulation, Threat, ThreatPipelineRun

    engine = create_async_engine(DB_URL, poolclass=NullPool)
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)  # as app.core.database
    created: list = []
    try:
        async with factory() as s:
            await svc.seed_catalog(s)
            await s.commit()
        async with factory() as s:
            threat = (await s.execute(select(Threat).where(Threat.key == "XSS"))).scalar_one()
            stamp = svc.now()
            emus = [Emulation(threat_id=threat.id, surface="WEB", version=900 + i, name=f"XSS test v{i}", code=GOOD,
                              code_sha256=svc.sha256(GOOD), status="AWAITING_APPROVAL", authored_by="offline-template",
                              created_at=stamp, updated_at=stamp) for i in range(2)]
            s.add_all(emus)
            run = await svc.new_run(s, "TRAINING")
            await s.flush()
            run.status = "AWAITING_APPROVAL"
            run.summary = {"emulation_ids": [e.id for e in emus]}
            await s.commit()
            created = [run.id, *[e.id for e in emus]]

        async with factory() as s:
            await svc.approve(s, await s.get(Emulation, created[1]), "admin")
            await s.commit()
        async with factory() as s:
            assert (await s.get(ThreatPipelineRun, created[0])).status == "AWAITING_APPROVAL"  # one still waits
        async with factory() as s:
            await svc.approve(s, await s.get(Emulation, created[2]), "admin")
            await s.commit()
        async with factory() as s:
            run = await s.get(ThreatPipelineRun, created[0])
            assert run.status == "DONE" and run.steps[-1]["stage"] == "PUBLISHED"

        # a run left stuck by the old behaviour is closed by the startup repair
        async with factory() as s:
            run = await s.get(ThreatPipelineRun, created[0])
            run.status = "AWAITING_APPROVAL"
            await s.commit()
        async with factory() as s:
            assert await svc.settle_stuck_runs(s) >= 1
            await s.commit()
        async with factory() as s:
            assert (await s.get(ThreatPipelineRun, created[0])).status == "DONE"
    finally:
        async with factory() as s:
            for cls, i in [(ThreatPipelineRun, created[0] if created else None), *[(Emulation, e) for e in created[1:]]]:
                row = await s.get(cls, i) if i else None
                if row is not None:
                    await s.delete(row)
            # approving retired the seed version: make it live again
            threat = (await s.execute(select(Threat).where(Threat.key == "XSS"))).scalar_one()
            seed = (await s.execute(select(Emulation).where(Emulation.threat_id == threat.id, Emulation.surface == "WEB",
                                                            Emulation.authored_by == "seed"))).scalars().first()
            if seed is not None:
                seed.status = "APPROVED"
            await s.commit()
        await engine.dispose()
