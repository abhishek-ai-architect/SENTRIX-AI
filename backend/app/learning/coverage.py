"""Which attacks has SENTRIX learned? Drives what the simulators may run.

An attack is *learned* when active learned patterns exist for it. Two strengths are used:

* ``detectable`` - machine-matched patterns (SIGNATURE / IOC / THRESHOLD) exist, so the
  attack will be flagged in raw logs (used by the live web-log simulator);
* ``known`` - any learned pattern, including WATCH guidance, exists for the technique, so
  correlation and the agents have grounded knowledge of it (used by the event simulator).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Dict, Iterable, List, Optional, Tuple

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

MATCHED_KINDS = ("SIGNATURE", "IOC", "THRESHOLD")


@dataclass(frozen=True)
class Requirement:
    """A pattern counts for an attack when its event type is listed and, if techniques are
    given, its ATT&CK technique shares a base ID with one of them."""
    event_types: Tuple[str, ...]
    techniques: Tuple[str, ...] = ()

    def accepts(self, event_type: Optional[str], mitre: Optional[str]) -> bool:
        if event_type not in self.event_types:
            return False
        base = (mitre or "").split(".")[0]
        return not self.techniques or base in {t.split(".")[0] for t in self.techniques}


@dataclass
class Coverage:
    detectable: int = 0
    known: int = 0
    documents: List[str] = field(default_factory=list)

    @property
    def is_detectable(self) -> bool:
        return self.detectable > 0

    @property
    def is_known(self) -> bool:
        return self.known > 0

    def to_dict(self) -> Dict[str, Any]:
        return {"detectable_patterns": self.detectable, "known_patterns": self.known,
                "documents": self.documents[:5]}


def evaluate(rows: Iterable[Dict[str, Any]], requirement: Requirement) -> Coverage:
    cov = Coverage()
    docs: List[str] = []
    for r in rows:
        if r.get("status", "ACTIVE") != "ACTIVE":
            continue
        if not requirement.accepts(r.get("event_type"), r.get("mitre_technique")):
            continue
        cov.known += 1
        if r["kind"] in MATCHED_KINDS:
            cov.detectable += 1
        title = r.get("document_title")
        if title and title not in docs:
            docs.append(title)
    cov.documents = docs
    return cov


# Live web-log scenarios (app.weblogs.generator) -> learned patterns that detect them.
# None = operational condition, not an attack (always available, never "learned").
WEBLOG_REQUIREMENTS: Dict[str, Optional[Requirement]] = {
    "CREDENTIAL_STUFFING": Requirement(("AUTH_FAILURE",)),
    "WEB_SCANNER": Requirement(("RECON",)),
    "SQLI_PROBE": Requirement(("SQL_INJECTION",)),
    "XSS_PROBE": Requirement(("WEB_EXPLOIT",), ("T1189",)),
    "PATH_TRAVERSAL": Requirement(("WEB_EXPLOIT",), ("T1190",)),
    "BOT_SCRAPING": Requirement(("WEB_SCRAPING",)),
    "ERROR_STORM": None,
}

# Event simulator scenarios (app.events.simulator) -> learned knowledge of the technique.
EVENT_REQUIREMENTS: Dict[str, Requirement] = {
    "BRUTE_FORCE": Requirement(("AUTH_FAILURE",)),
    "PORT_SCAN": Requirement(("PORT_SCAN",)),
    "SQLI": Requirement(("SQL_INJECTION",)),
    "RANSOMWARE": Requirement(("C2_BEACON",)),
    "PRIVILEGE_ESCALATION": Requirement(("PRIVILEGE_ESCALATION",)),
    "EXFILTRATION": Requirement(("DATA_EXFILTRATION",)),
}


async def load_rows(session: AsyncSession) -> List[Dict[str, Any]]:
    from app.models.knowledge import KnowledgeDocument
    from app.models.threat_pattern import ThreatPattern

    rows = (await session.execute(
        select(ThreatPattern.kind, ThreatPattern.event_type, ThreatPattern.mitre_technique,
               ThreatPattern.status, KnowledgeDocument.title)
        .outerjoin(KnowledgeDocument, KnowledgeDocument.id == ThreatPattern.document_id)
        .where(ThreatPattern.status == "ACTIVE"))).all()
    return [{"kind": k, "event_type": e, "mitre_technique": m, "status": s, "document_title": t}
            for k, e, m, s, t in rows]


async def load_rows_default() -> List[Dict[str, Any]]:
    from app.core.database import AsyncSessionLocal

    async with AsyncSessionLocal() as session:
        return await load_rows(session)
