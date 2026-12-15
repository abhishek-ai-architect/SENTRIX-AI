"""The threat catalogue as the detection playbook.

Threats live in the ``threats`` table. Seeded threats come from ``seed/catalog.json`` and new
threats are added by the Threat Analyst agent during training. Processes keep an in-memory
copy (``current()``), refreshed from the database when training starts, so the deterministic
extractor and the detection-engineering prompt always see every threat SENTRIX knows.
"""
from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

logger = logging.getLogger("sentrix.threats")

SEED_DIR = Path(__file__).parent / "seed"


@dataclass(frozen=True)
class Concept:
    """One threat as the extractor uses it (immutable snapshot of a ``threats`` row)."""
    key: str
    label: str
    triggers: str                       # combined regex over normalised document text ('' = never)
    category: str                       # ATT&CK tactic
    mitre: str
    severity: str
    event_type: str
    signatures: Tuple[Tuple[str, str, str], ...] = ()   # (name, regex, field)
    threshold: Optional[Tuple[str, str, str, int, int]] = None  # (name, selector, field, count, window)
    watch: Tuple[str, ...] = ()
    kind: str = "ATTACK"


def concept_from_dict(d: Dict[str, Any]) -> Concept:
    triggers = [t for t in (d.get("triggers") or []) if isinstance(t, str) and t.strip()]
    threshold = d.get("threshold") or None
    return Concept(
        key=d["key"], label=d.get("name") or d["key"].replace("_", " ").title(),
        triggers="|".join(f"(?:{t})" for t in triggers),
        category=d.get("category") or "UNKNOWN", mitre=d.get("mitre_technique") or "",
        severity=d.get("severity") or "MEDIUM", event_type=d.get("event_type") or d["key"],
        signatures=tuple((s["name"], s["pattern"], s.get("field") or "any")
                         for s in (d.get("signatures") or []) if s.get("pattern")),
        threshold=(threshold["name"], threshold["pattern"], threshold.get("field") or "any",
                   int(threshold["count"]), int(threshold["window"])) if threshold else None,
        watch=tuple(d.get("watch") or ()), kind=d.get("kind") or "ATTACK",
    )


@dataclass
class Catalog:
    concepts: Tuple[Concept, ...] = ()
    by_key: Dict[str, Concept] = field(default_factory=dict)

    @classmethod
    def build(cls, items: Iterable[Dict[str, Any]]) -> "Catalog":
        concepts = []
        for item in items:
            try:
                concepts.append(concept_from_dict(item))
            except (KeyError, TypeError, ValueError) as exc:
                logger.warning("Skipping malformed threat %s: %s", item.get("key"), exc)
        return cls(tuple(concepts), {c.key: c for c in concepts})

    @property
    def detectable(self) -> Tuple[Concept, ...]:
        """Attacks with document triggers (operational conditions are never learned as threats)."""
        return tuple(c for c in self.concepts if c.kind == "ATTACK" and c.triggers)

    def first_for_event_type(self, event_type: str) -> Optional[Concept]:
        return next((c for c in self.concepts if c.event_type == event_type and c.kind == "ATTACK"), None)

    def keys(self) -> List[str]:
        return [c.key for c in self.concepts if c.kind == "ATTACK"]


def load_seed_threats() -> List[Dict[str, Any]]:
    return json.loads((SEED_DIR / "catalog.json").read_text(encoding="utf-8"))["threats"]


def load_seed_emulations() -> List[Dict[str, Any]]:
    manifest = json.loads((SEED_DIR / "emulations.json").read_text(encoding="utf-8"))["emulations"]
    for item in manifest:
        item["code"] = (SEED_DIR / "emulations" / item["file"]).read_text(encoding="utf-8")
    return manifest


def threat_to_dict(t: Any) -> Dict[str, Any]:
    return {"key": t.key, "name": t.name, "kind": t.kind, "category": t.category,
            "mitre_technique": t.mitre_technique, "severity": t.severity, "event_type": t.event_type,
            "triggers": t.triggers or [], "signatures": t.signatures or [], "threshold": t.threshold,
            "watch": t.watch or []}


_current: Optional[Catalog] = None


def current() -> Catalog:
    """The catalogue this process last loaded (the seed file until the database is read)."""
    global _current
    if _current is None:
        _current = Catalog.build(load_seed_threats())
    return _current


def set_current(catalog: Catalog) -> Catalog:
    global _current
    _current = catalog
    return catalog


async def refresh(session) -> Catalog:
    """Reload the catalogue from the database (every ACTIVE threat)."""
    from sqlalchemy import select

    from app.models.threat import Threat

    rows = (await session.execute(select(Threat).where(Threat.status == "ACTIVE"))).scalars().all()
    if not rows:
        return current()
    return set_current(Catalog.build(threat_to_dict(t) for t in rows))


_KEY_CLEAN = re.compile(r"[^A-Z0-9]+")


def make_key(name: str) -> str:
    return _KEY_CLEAN.sub("_", name.upper()).strip("_")[:64] or "THREAT"
