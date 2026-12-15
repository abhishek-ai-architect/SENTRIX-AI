from datetime import datetime, timezone
from typing import List, Optional
import uuid
from sqlalchemy import Text, and_, cast, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import NotFoundException
from app.incidents.service import IncidentService
from app.models.incident import Incident
from app.models.report import Report
from app.models.user import User


class ReportService:
    @staticmethod
    async def list_reports(db: AsyncSession) -> List[Report]:
        stmt = select(Report).order_by(Report.created_at.desc())
        result = await db.execute(stmt)
        return list(result.scalars().all())

    @staticmethod
    async def search_reports(db: AsyncSession, *, date_from=None, date_to=None, q: Optional[str] = None,
                             threat: Optional[str] = None, severity: Optional[str] = None, source: Optional[str] = None,
                             page: int = 1, page_size: int = 20):
        """Filter by attack time (first/last seen, else creation), text, threat and severity."""
        conds = []
        seen_start = func.coalesce(Report.first_seen, Report.created_at)
        seen_end = func.coalesce(Report.last_seen, Report.created_at)
        if date_from is not None:
            conds.append(seen_end >= date_from)
        if date_to is not None:
            conds.append(seen_start <= date_to)
        if threat:
            conds.append(or_(Report.threat_key == threat, Report.threat_name == threat))
        if severity:
            conds.append(Report.severity.in_([s.strip().upper() for s in severity.split(",") if s.strip()]))
        if source:
            conds.append(Report.source == source.upper())
        if q:
            like = f"%{q.strip()}%"
            conds.append(or_(Report.title.ilike(like), Report.incident_id.ilike(like), Report.threat_name.ilike(like),
                             Report.threat_key.ilike(like), cast(Report.source_ips, Text).ilike(like),
                             Report.markdown_content.ilike(like)))
        where = and_(*conds) if conds else True
        total = (await db.execute(select(func.count()).select_from(Report).where(where))).scalar_one()
        rows = (await db.execute(
            select(Report).where(where).order_by(seen_end.desc(), Report.created_at.desc())
            .offset((page - 1) * page_size).limit(page_size)
        )).scalars().all()
        return list(rows), int(total)

    @staticmethod
    async def threat_facets(db: AsyncSession):
        rows = (await db.execute(
            select(Report.threat_key, Report.threat_name, func.count()).where(Report.threat_key.isnot(None))
            .group_by(Report.threat_key, Report.threat_name).order_by(func.count().desc())
        )).all()
        return [{"key": k, "name": n or k, "reports": c} for k, n, c in rows]

    @staticmethod
    async def get_report(db: AsyncSession, report_id: str) -> Report:
        report = await db.get(Report, report_id)
        if not report:
            raise NotFoundException(f"Report {report_id} not found")
        return report

    @staticmethod
    async def generate_incident_report(
        db: AsyncSession,
        incident_id: str,
        user: User,
        report_type: str = "INCIDENT_SUMMARY",
        custom_title: Optional[str] = None
    ) -> Report:
        incident = await IncidentService.get_incident(db, incident_id)
        events = await IncidentService.get_incident_events(db, incident_id)

        title = custom_title or f"{report_type.replace('_', ' ').title()}: {incident.title}"
        report_id = f"rep_{uuid.uuid4().hex[:10]}"

        # Synthesize professional markdown report
        markdown_body = f"""# {title}

**Report ID**: `{report_id}`  
**Classification**: INTERNAL RESTRICTED // SOC INCIDENT AUDIT  
**Generated Date**: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M:%S UTC')}  
**Author**: {user.username} ({user.role.upper()})  
**Environment**: SENTRIX AI Simulated SOC  

---

## 1. Executive Summary

| Attribute | Incident Detail |
|---|---|
| **Incident ID** | `{incident.id}` |
| **Severity** | **{incident.severity}** |
| **Current Status** | `{incident.status}` |
| **Attack Category** | `{incident.attack_category}` |
| **MITRE Technique** | `{incident.mitre_technique or 'N/A'}` |
| **Source IP** | `{incident.source_ip or 'N/A'}` |
| **Destination Host** | `{incident.destination_ip or 'N/A'}` |
| **Total Correlated Events** | {incident.event_count} |
| **Human Sign-off** | {'APPROVED' if incident.human_approved else 'PENDING AUTHORIZATION'} |

### Triage Assessment
{incident.triage_summary or 'Standard automated triage performed. Telemetry exceeds baseline threat thresholds.'}

---

## 2. Investigative Hypotheses & Evidence

{incident.investigation_notes or 'Investigation confirmed anomalous multi-event cluster matching signature definitions.'}

---

## 3. Recommended Defensive Actions (NIST SP 800-61r2)

All operational mitigations require human analyst authorization:

1. **Containment**: Network isolation of source indicators at ingress perimeter.
2. **Eradication**: Revocation of active session tokens and forensic binary validation.
3. **Recovery**: Continuous monitoring for repeated intrusion attempts over 48 hours.

---
*Generated by SENTRIX AI Autonomous SOC Suite*
"""

        report = Report(
            id=report_id,
            title=title,
            report_type=report_type,
            incident_id=incident.id,
            markdown_content=markdown_body,
            metadata_json={
                "severity": incident.severity,
                "event_count": incident.event_count,
                "human_approved": incident.human_approved
            },
            created_by_id=user.id,
            created_at=datetime.now(timezone.utc)
        )
        db.add(report)
        await db.commit()
        await db.refresh(report)
        return report

