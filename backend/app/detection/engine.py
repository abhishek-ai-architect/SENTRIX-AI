from dataclasses import replace
from datetime import datetime, timedelta, timezone
import random
from typing import Optional, Tuple
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.detection.rules import DETECTION_RULES, RULES_BY_ID, WEB_PROTOCOLS, DetectionRule
from app.models.event import SecurityEvent
from app.models.incident import Incident, IncidentEvent


def event_weight(event: SecurityEvent) -> int:
    """How many detections one event stands for: a web-log event aggregates every flagged log
    line of its burst (``aggregated_records``), any other event counts once."""
    try:
        return max(1, int(((getattr(event, "payload_json", None) or {}).get("aggregated_records")) or 1))
    except (TypeError, ValueError):
        return 1


class DetectionEngine:
    @staticmethod
    def _find_matching_rule(event: SecurityEvent) -> Optional[DetectionRule]:
        """Match event to detection rule using event_type, protocol, and signatures."""
        # A threat SENTRIX learned fired on this event: name the incident after that threat, not after
        # a generic built-in rule for the event type (an RCE burst is a WEB_EXPLOIT, like SQL injection).
        payload = getattr(event, "payload_json", None) or {}
        if any(isinstance(d, dict) and d.get("threat_key") for d in payload.get("learned_detections") or []):
            learned = DetectionEngine._learned_rule(event)
            if learned is not None:
                builtin = DetectionEngine._builtin_rule(event)
                if builtin is not None and builtin.mitre_technique_id and builtin.mitre_technique_id == learned.mitre_technique_id:
                    # same technique as a built-in rule: keep its (lower) threshold
                    learned = replace(learned, threshold_count=min(learned.threshold_count, builtin.threshold_count))
                return learned
        builtin = DetectionEngine._builtin_rule(event)
        if builtin is not None:
            return builtin
        learned = DetectionEngine._learned_rule(event)
        if learned is not None:
            return learned
        # Fallback if event specifies critical/high
        if event.severity.upper() in ["CRITICAL", "HIGH"]:
            return DETECTION_RULES[0]
        return None

    @staticmethod
    def _builtin_rule(event: SecurityEvent) -> Optional[DetectionRule]:
        """The built-in rule for the event type and protocol, if any."""
        e_type = event.event_type.upper()
        # Web-application telemetry (e.g. from access logs) has its own rules, so web credential
        # stuffing and scanning are not reported as SSH brute force or network port scans.
        if (event.protocol or "").upper() in WEB_PROTOCOLS:
            if e_type in ("AUTH_FAILURE", "BRUTE_FORCE"):
                return RULES_BY_ID["RULE-007"]
            if e_type in ("RECON", "WEB_SCAN"):
                return RULES_BY_ID["RULE-008"]
        for rule in DETECTION_RULES:
            if "BRUTE_FORCE" in rule.attack_category or rule.mitre_technique_id == "T1110.001":
                if e_type in ["AUTH_FAILURE", "BRUTE_FORCE"] and event.protocol.upper() in ["SSH", "RDP"]:
                    return rule
            elif rule.attack_category == "DISCOVERY" or rule.mitre_technique_id == "T1046":
                if e_type in ["PORT_SCAN", "RECON"]:
                    return rule
            elif rule.attack_category == "INITIAL_ACCESS" or rule.mitre_technique_id == "T1190":
                if e_type in ["SQL_INJECTION", "WEB_EXPLOIT"]:
                    return rule
            elif rule.attack_category == "COMMAND_AND_CONTROL" or rule.mitre_technique_id == "T1071.001":
                if e_type in ["MALWARE_BEACON", "C2_BEACON"]:
                    return rule
            elif rule.attack_category == "PRIVILEGE_ESCALATION" or rule.mitre_technique_id == "T1068":
                if e_type in ["PRIVILEGE_ESCALATION", "SUDO_EXPLOIT"]:
                    return rule
            elif rule.attack_category == "EXFILTRATION" or rule.mitre_technique_id == "T1048":
                if e_type in ["DATA_EXFILTRATION", "EXFIL_BURST"]:
                    return rule
        return None

    @staticmethod
    def _learned_rule(event: SecurityEvent) -> Optional[DetectionRule]:
        """Correlation rule for a threat SENTRIX learned from training (no built-in rule):
        from the learned detections that fired on the event, else the threat catalogue entry
        for the event type."""
        from app.threats.catalog import current

        payload = getattr(event, "payload_json", None) or {}
        fired = [d for d in payload.get("learned_detections") or [] if isinstance(d, dict) and d.get("threat_key")]
        concept = None
        if fired:
            concept = current().by_key.get(fired[0]["threat_key"])
        if concept is None:
            concept = next((c for c in current().concepts if c.event_type == event.event_type.upper()
                            and c.kind == "ATTACK"), None)
        if concept is None:
            return None
        return DetectionRule(
            rule_id=f"LEARNED-{concept.key}"[:32], name=concept.label,
            description=f"Learned detection for {concept.label} (taught by the knowledge base).",
            mitre_technique_id=concept.mitre or "", attack_category=concept.category,
            severity=concept.severity, threshold_count=3, time_window_seconds=300)

    @classmethod
    async def process_event(
        cls,
        db: AsyncSession,
        event: SecurityEvent
    ) -> Optional[Incident]:
        """Evaluate event against detection criteria and correlate into an Incident."""
        rule = cls._find_matching_rule(event)
        if not rule:
            return None

        # Check for open/investigating incident with matching source_ip and attack category within last 24h
        now = datetime.now(timezone.utc)
        recent_threshold = now - timedelta(hours=24)

        stmt = select(Incident).where(
            Incident.source_ip == event.source_ip,
            Incident.attack_category == rule.attack_category,
            # same technique too: two different attacks from one address are two incidents
            Incident.mitre_technique == (rule.mitre_technique_id or ""),
            Incident.status.in_(["NEW", "TRIAGED", "INVESTIGATING", "CONTAINED"]),
            Incident.created_at >= recent_threshold
        ).order_by(Incident.created_at.desc())

        result = await db.execute(stmt)
        existing_incident = result.scalars().first()

        if existing_incident:
            # Correlate event into existing incident
            existing_incident.event_count += event_weight(event)
            existing_incident.updated_at = now
            # Escalate severity if incoming event is higher
            severity_ranks = {"INFO": 0, "LOW": 1, "MEDIUM": 2, "HIGH": 3, "CRITICAL": 4}
            if severity_ranks.get(event.severity, 0) > severity_ranks.get(existing_incident.severity, 0):
                existing_incident.severity = event.severity

            # Link in bridge table
            link = IncidentEvent(incident_id=existing_incident.id, event_id=event.id)
            db.add(link)
            await db.commit()
            return existing_incident

        # Query recent event frequency to check rule threshold
        window_start = now - timedelta(seconds=rule.time_window_seconds)
        recent = (await db.execute(select(SecurityEvent).where(
            SecurityEvent.source_ip == event.source_ip,
            SecurityEvent.event_type == event.event_type,
            SecurityEvent.timestamp >= window_start
        ).limit(500))).scalars().all()
        matched_count = sum(event_weight(e) for e in recent)
        if not any(e.id == event.id for e in recent):
            matched_count += event_weight(event)
        matched_count = matched_count or 1

        if matched_count >= rule.threshold_count:
            # Generate new Incident ID: INC-2026-XXXX
            rand_suffix = random.randint(1000, 9999)
            incident_id = f"INC-2026-{rand_suffix}"

            # Ensure ID uniqueness
            while (await db.get(Incident, incident_id)) is not None:
                rand_suffix = random.randint(1000, 9999)
                incident_id = f"INC-2026-{rand_suffix}"

            new_incident = Incident(
                id=incident_id,
                title=f"{rule.name} from {event.source_ip}",
                description=(
                    f"Automated detection triggered by rule {rule.rule_id}. "
                    f"Observed {matched_count} matching '{event.event_type}' events "
                    f"targeting destination {event.destination_ip}:{event.port or 'N/A'}. "
                    f"Associated technique: {rule.mitre_technique_id} ({rule.attack_category})."
                ),
                severity=rule.severity,
                status="NEW",
                attack_category=rule.attack_category,
                mitre_technique=rule.mitre_technique_id,
                source_ip=event.source_ip,
                destination_ip=event.destination_ip,
                event_count=matched_count,
                triage_summary=(
                    f"Automated Triage: High probability threat detected ({rule.attack_category}). "
                    f"Telemetry correlates multiple indicators from source {event.source_ip}. "
                    f"Recommended immediate investigation."
                ),
                human_approved=False
            )
            db.add(new_incident)
            await db.flush()

            # Link current event
            link = IncidentEvent(incident_id=new_incident.id, event_id=event.id)
            db.add(link)
            await db.commit()
            return new_incident

        return None

