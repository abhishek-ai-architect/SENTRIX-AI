"""Which threats has SENTRIX learned? Drives what the simulators may run.

Patterns are linked to the threat they detect (``threat_patterns.threat_id``), so coverage is
read per threat key, with no hardcoded scenario table. Two strengths are used:

* ``detectable`` - machine-matched patterns (SIGNATURE / IOC / THRESHOLD) exist, so the
  attack will be flagged in raw logs (live web-log simulator);
* ``known`` - any learned pattern, including WATCH guidance, exists for the threat, so
  correlation and the agents have grounded knowledge of it (event simulator).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Dict, List

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

MATCHED_KINDS = ("SIGNATURE", "IOC", "THRESHOLD")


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


async def threat_coverage(session: AsyncSession) -> Dict[str, Coverage]:
    """Active learned patterns per threat key, with the documents they were learned from."""
    from app.models.knowledge import KnowledgeDocument
    from app.models.threat import Threat
    from app.models.threat_pattern import ThreatPattern

    rows = (await session.execute(
        select(Threat.key, ThreatPattern.kind, KnowledgeDocument.title)
        .join(Threat, Threat.id == ThreatPattern.threat_id)
        .outerjoin(KnowledgeDocument, KnowledgeDocument.id == ThreatPattern.document_id)
        .where(ThreatPattern.status == "ACTIVE"))).all()
    out: Dict[str, Coverage] = {}
    for key, kind, title in rows:
        cov = out.setdefault(key, Coverage())
        cov.known += 1
        if kind in MATCHED_KINDS:
            cov.detectable += 1
        if title and title not in cov.documents:
            cov.documents.append(title)
    return out


async def threat_coverage_default() -> Dict[str, Coverage]:
    from app.core.database import AsyncSessionLocal

    async with AsyncSessionLocal() as session:
        return await threat_coverage(session)
