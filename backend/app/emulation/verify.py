"""Verification gate for emulation code (AI-written, rewritten or hand-edited).

Checks, in order, each one feeding a precise reason back to the agent when it fails:

1. policy        - static allow-list (no files, network, processes, introspection)
2. execution     - runs in the sandbox within CPU, memory and time limits
3. telemetry     - records are well-formed for the surface (web log line / security event)
4. detection     - attacks: SENTRIX's learned patterns for the threat catch it, normal records
                   stay quiet. Operational conditions: nothing is flagged.
5. faithfulness  - optional AI judge: does the output match the threat profile's procedure
                   and observables?
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any, Awaitable, Callable, Dict, List, Optional

from app.emulation import records as rec
from app.emulation.runner import run_code
from app.emulation.sandbox import policy
from app.emulation.scoring import score as score_records
from app.learning.matcher import PatternMatcher

VERIFY_COUNT = 80
VERIFY_SEED = 1337
MIN_VALID_RATIO = 0.9
MIN_THREAT_RECALL = 0.5
MAX_FALSE_ALARM_RATE = 0.1
MAX_OPERATIONAL_FLAG_RATE = 0.05
MIN_FAITHFULNESS = 0.6
SAMPLE_SIZE = 25

Judge = Callable[[Dict[str, Any], str, List[Dict[str, Any]]], Awaitable[Dict[str, Any]]]


@dataclass
class Verification:
    passed: bool = False
    failure: Optional[str] = None          # policy | execution | telemetry | detection | faithfulness
    checks: List[Dict[str, Any]] = field(default_factory=list)
    score: Dict[str, Any] = field(default_factory=dict)
    issues: List[str] = field(default_factory=list)
    feedback: str = ""
    sample: List[Dict[str, Any]] = field(default_factory=list)
    logs: List[str] = field(default_factory=list)
    faithfulness: Optional[Dict[str, Any]] = None
    duration_ms: int = 0

    def add(self, name: str, status: str, detail: str) -> None:
        self.checks.append({"name": name, "status": status, "detail": detail})

    def fail(self, name: str, detail: str, feedback: str) -> "Verification":
        self.add(name, "fail", detail)
        self.passed, self.failure, self.feedback = False, name, feedback
        for remaining in ("policy", "execution", "telemetry", "detection", "faithfulness"):
            if remaining not in {c["name"] for c in self.checks}:
                self.add(remaining, "skip", "not run: an earlier check failed")
        return self

    def to_dict(self) -> Dict[str, Any]:
        d = asdict(self)
        d.pop("sample", None)
        return d


async def verify(code: str, surface: str, threat: Dict[str, Any], matcher: PatternMatcher,
                 judge: Optional[Judge] = None, count: int = VERIFY_COUNT, seed: int = VERIFY_SEED,
                 emulation_id: Optional[str] = None,
                 judge_skip: str = "no AI model available to judge") -> Verification:
    v = Verification()
    kind = threat.get("kind", "ATTACK")

    verdict = policy.check(code)
    if not verdict.ok:
        return v.fail("policy", verdict.message(),
                      f"The code broke the sandbox policy: {verdict.message()}. Use only the SDK and the allowed imports.")
    v.add("policy", "pass", "only SDK calls and allowed imports")

    result = await run_code(code, surface, count=count, seed=seed, salt=threat["key"])
    v.logs, v.duration_ms = result.logs, result.duration_ms
    if not result.ok:
        return v.fail("execution", result.describe_error(),
                      f"Running generate(ctx) failed with {result.describe_error()}. Fix the error.")
    if result.overflow:
        last = result.records[-1] if result.records else {}
        return v.fail("execution", f"generate() yielded {len(result.records) + result.overflow}{'+' if result.overflow >= 1000 else ''} "
                                   f"records but ctx.count is {count}: the last {result.overflow} were discarded",
                      f"generate() yielded more than ctx.count ({count}) records. Everything after record {count} is "
                      f"discarded, so the attack's later stages never reached the log (record {count} was "
                      f"{_kind(last)}). Budget ctx.count across every stage, including ctx.benign() records, and "
                      "yield the late stages (for example the success and the follow-up action) within it.")
    v.add("execution", "pass", f"{len(result.records)} records in {result.duration_ms} ms")

    normalized, issues = rec.normalize(result.records, surface, threat, emulation_id)
    v.issues = issues
    valid_ratio = len(normalized) / len(result.records) if result.records else 0.0
    attacks = sum(1 for r in normalized if r.get("threat"))
    if valid_ratio < MIN_VALID_RATIO or len(normalized) < min(count, 10):
        return v.fail("telemetry", f"{len(normalized)} of {len(result.records)} records valid; " + "; ".join(issues[:3]),
                      "Some records are malformed: " + "; ".join(issues[:5]) + f". Produce {count} well-formed records.")
    if kind == "ATTACK" and not attacks:
        return v.fail("telemetry", "no attack records (all marked attack=False)",
                      "Every record was marked attack=False. Attack records must keep the default attack=True.")
    v.add("telemetry", "pass", f"{len(normalized)} well-formed records, {attacks} attack records")

    spacing = 1.0 if surface.upper() == "EVENT" else 0.1
    v.score = score_records(normalized, surface, matcher, threat["key"], kind=kind, spacing_seconds=spacing)
    v.sample = normalized[:SAMPLE_SIZE]
    s = v.score
    if kind != "ATTACK":
        if s["false_alarm_rate"] > MAX_OPERATIONAL_FLAG_RATE:
            return v.fail("detection", f"{s['flagged']} of {s['records']} records were flagged as attacks",
                          "This is an operational condition, not an attack, but learned detections flag it. "
                          "Make the records look like the outage described, without attack signatures.")
        v.add("detection", "pass", "no detections fire (operational condition)")
    else:
        recall = s.get("threat_recall") or 0.0
        if s["detected_sources"] < 1 or recall < MIN_THREAT_RECALL:
            missed = [r for r in normalized if r.get("threat") and not any(
                d.get("threat_key") == threat["key"] for d in r.get("detections") or [])][:3]
            return v.fail("detection", f"{s['detected_by_threat']} of {s['attack_records']} attack records caught "
                                       f"by {threat['key']} patterns (recall {recall:.0%})",
                          "SENTRIX's learned detections for this threat do not catch the generated attack "
                          f"(recall {recall:.0%}). Make the records carry the observables the threat profile "
                          "describes. Examples of missed records: " + "; ".join(_brief(r) for r in missed))
        if s["false_alarm_rate"] > MAX_FALSE_ALARM_RATE:
            return v.fail("detection", f"{s['false_alarms']} of {s['benign_records']} normal records flagged",
                          "Records marked attack=False are flagged as attacks. Keep normal traffic free of attack traits.")
        v.add("detection", "pass", f"threat recall {recall:.0%}, {s['detected_sources']}/{s['attack_sources']} "
                                   f"attackers caught, false alarms {s['false_alarm_rate']:.0%}")

    if judge is None:
        v.add("faithfulness", "skip", judge_skip)
    else:
        try:
            verdict_j = await judge(threat, surface, normalized)  # every record: later stages count
        except Exception as exc:  # the judge is advisory when unavailable
            v.add("faithfulness", "skip", f"judge unavailable ({exc.__class__.__name__})")
        else:
            v.faithfulness = verdict_j
            fs = float(verdict_j.get("score") or 0)
            if fs < MIN_FAITHFULNESS:
                return v.fail("faithfulness", f"judge score {fs:.2f}: " + "; ".join(verdict_j.get("issues") or [])[:300],
                              "A reviewer found the output does not match the threat: "
                              + "; ".join(verdict_j.get("issues") or []))
            v.add("faithfulness", "pass", f"judge score {fs:.2f}")
    v.passed = True
    return v


def _kind(r: Dict[str, Any]) -> str:
    if r.get("kind") == "web":
        return f"{r.get('method')} {r.get('path')}"
    return f"{r.get('event_type')} {str(r.get('signature') or '')[:60]}".strip() or "empty"


def _brief(r: Dict[str, Any]) -> str:
    if "method" in r:
        return f"{r['status']} {r['method']} {r['path']}{'?' + r['query'] if r['query'] else ''} ua={r['user_agent'][:40]}"
    return f"{r['event_type']} {r['signature_name']} {str(r['payload_json'])[:80]}"
