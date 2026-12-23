from datetime import datetime, timedelta, timezone
import math
from typing import Any, Dict, List, Optional, Tuple
import uuid
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import NotFoundException
from app.events.schemas import SecurityEventResponse
from app.models.event import SecurityEvent
from app.models.incident import Incident, IncidentEvent
from app.models.user import User
from app.realtime.publisher import RealtimePublisher


class IncidentService:
    @staticmethod
    async def list_incidents(
        db: AsyncSession,
        page: int = 1,
        page_size: int = 20,
        severity: Optional[str] = None,
        status: Optional[str] = None,
        attack_category: Optional[str] = None,
        search: Optional[str] = None
    ) -> Tuple[List[Incident], int, int]:
        """Paginated incidents with server-side filters and sorting."""
        query = select(Incident)
        count_query = select(func.count(Incident.id))

        if severity:
            query = query.where(Incident.severity == severity.upper())
            count_query = count_query.where(Incident.severity == severity.upper())

        if status:
            query = query.where(Incident.status == status.upper())
            count_query = count_query.where(Incident.status == status.upper())

        if attack_category:
            query = query.where(Incident.attack_category == attack_category)
            count_query = count_query.where(Incident.attack_category == attack_category)

        if search:
            search_pattern = f"%{search}%"
            filter_cond = (
                (Incident.id.ilike(search_pattern)) |
                (Incident.title.ilike(search_pattern)) |
                (Incident.description.ilike(search_pattern)) |
                (Incident.source_ip.ilike(search_pattern)) |
                (Incident.mitre_technique.ilike(search_pattern))
            )
            query = query.where(filter_cond)
            count_query = count_query.where(filter_cond)

        total_res = await db.execute(count_query)
        total = total_res.scalar_one() or 0
        total_pages = math.ceil(total / page_size) if total > 0 else 1

        offset = (page - 1) * page_size
        query = query.order_by(Incident.updated_at.desc()).offset(offset).limit(page_size)

        result = await db.execute(query)
        items = list(result.scalars().all())

        return items, total, total_pages

    @staticmethod
    async def get_incident(db: AsyncSession, incident_id: str) -> Incident:
        incident = await db.get(Incident, incident_id)
        if not incident:
            raise NotFoundException(f"Incident {incident_id} not found")
        return incident

    @staticmethod
    async def get_incident_events(db: AsyncSession, incident_id: str) -> List[SecurityEvent]:
        stmt = (
            select(SecurityEvent)
            .join(IncidentEvent, IncidentEvent.event_id == SecurityEvent.id)
            .where(IncidentEvent.incident_id == incident_id)
            .order_by(SecurityEvent.timestamp.desc())
        )
        result = await db.execute(stmt)
        return list(result.scalars().all())

    @staticmethod
    async def update_status(
        db: AsyncSession,
        incident_id: str,
        new_status: str,
        notes: Optional[str] = None
    ) -> Incident:
        incident = await IncidentService.get_incident(db, incident_id)
        incident.status = new_status.upper()
        if notes:
            incident.investigation_notes = (
                f"{incident.investigation_notes or ''}\n[{datetime.now(timezone.utc).isoformat()}] Status changed to {new_status}: {notes}".strip()
            )
        incident.updated_at = datetime.now(timezone.utc)
        await db.commit()
        await db.refresh(incident)

        # Notify via WebSocket
        await RealtimePublisher.publish(
            channel="incidents",
            message_type="INCIDENT_STATUS_CHANGED",
            data={
                "id": incident.id,
                "status": incident.status,
                "severity": incident.severity,
                "updated_at": incident.updated_at.isoformat()
            }
        )

        return incident

    @staticmethod
    async def record_verdict(
        db: AsyncSession,
        incident_id: str,
        verdict: str,
        user: User,
        notes: Optional[str] = None,
    ) -> Tuple[Incident, List[Dict[str, Any]]]:
        """Analyst verdict on an incident; teaches the learned patterns that raised it.

        TRUE_POSITIVE raises the confidence of every learned pattern that fired on the incident's
        events; FALSE_POSITIVE lowers it (and closes the incident). Changing a verdict reverses
        the earlier one first, so each incident counts once.
        """
        from app.core.exceptions import ValidationException
        from app.learning.store import VERDICTS, apply_verdict, pattern_ids_from_events, revert_verdict
        from app.models.audit import AuditLog

        verdict = verdict.upper()
        if verdict not in VERDICTS:
            raise ValidationException("verdict must be TRUE_POSITIVE or FALSE_POSITIVE")
        incident = await IncidentService.get_incident(db, incident_id)
        events = await IncidentService.get_incident_events(db, incident_id)
        pattern_ids = pattern_ids_from_events(events)
        previous = incident.analyst_verdict
        changes: List[Dict[str, Any]] = []
        if previous != verdict:
            if previous in VERDICTS:
                await revert_verdict(db, pattern_ids, previous)
            changes = await apply_verdict(db, pattern_ids, verdict)
        incident.analyst_verdict = verdict
        now = datetime.now(timezone.utc)
        if verdict == "FALSE_POSITIVE":
            incident.status = "CLOSED"
        label = "true positive" if verdict == "TRUE_POSITIVE" else "false positive"
        incident.investigation_notes = (
            f"{incident.investigation_notes or ''}\n[{now.isoformat()}] {user.username} marked this incident as a "
            f"{label}; {len(changes)} learned pattern(s) updated.{(' ' + notes) if notes else ''}"
        ).strip()
        incident.updated_at = now
        db.add(AuditLog(
            user_id=user.id, action="INCIDENT_VERDICT", resource_type="incident", resource_id=incident.id,
            details={"verdict": verdict, "previous": previous, "patterns": [c["pattern_id"] for c in changes]},
        ))
        await db.commit()
        await db.refresh(incident)
        await RealtimePublisher.publish(
            channel="incidents",
            message_type="INCIDENT_STATUS_CHANGED",
            data={"id": incident.id, "status": incident.status, "severity": incident.severity,
                  "updated_at": incident.updated_at.isoformat()},
        )
        return incident, changes

    @staticmethod
    async def approve_response_plan(
        db: AsyncSession,
        incident_id: str,
        analyst: User,
        approved: bool,
        comments: Optional[str] = None
    ) -> Incident:
        """Human-in-the-Loop review and authorization gate."""
        incident = await IncidentService.get_incident(db, incident_id)
        incident.human_approved = approved
        incident.approved_by_id = analyst.id
        if approved:
            incident.status = "CONTAINED"
            action_desc = f"Response Plan APPROVED by analyst {analyst.username}"
        else:
            action_desc = f"Response Plan REJECTED by analyst {analyst.username}"

        if comments:
            action_desc += f": {comments}"

        incident.investigation_notes = (
            f"{incident.investigation_notes or ''}\n[{datetime.now(timezone.utc).isoformat()}] {action_desc}".strip()
        )
        incident.updated_at = datetime.now(timezone.utc)
        await db.commit()
        await db.refresh(incident)

        await RealtimePublisher.publish(
            channel="incidents",
            message_type="RESPONSE_PLAN_REVIEWED",
            data={
                "id": incident.id,
                "approved": approved,
                "status": incident.status,
                "analyst": analyst.username,
                "updated_at": incident.updated_at.isoformat()
            }
        )
        return incident

    @staticmethod
    async def _event_timeline(db: AsyncSession, hours: int = 24, now: Optional[datetime] = None) -> List[Dict[str, Any]]:
        """Security events ingested per hour over the last `hours` hours, oldest first, empty hours as 0."""
        now = now or datetime.now(timezone.utc)
        end = now.replace(minute=0, second=0, microsecond=0)
        start = end - timedelta(hours=hours - 1)
        bucket = func.date_trunc("hour", SecurityEvent.created_at)
        res = await db.execute(
            select(bucket, func.count(SecurityEvent.id))
            .where(SecurityEvent.created_at >= start)
            .group_by(bucket)
        )
        counts: Dict[datetime, int] = {}
        for hour, n in res.all():
            if hour is None:
                continue
            if hour.tzinfo is None:
                hour = hour.replace(tzinfo=timezone.utc)
            counts[hour.astimezone(timezone.utc)] = int(n)
        return [
            {"timestamp": (start + timedelta(hours=i)).isoformat(), "count": counts.get(start + timedelta(hours=i), 0)}
            for i in range(hours)
        ]

    @staticmethod
    async def get_dashboard_metrics(db: AsyncSession) -> Dict[str, Any]:
        """Aggregate real-time metrics for the Apple-inspired SOC overview dashboard."""
        # Total security events
        total_events_res = await db.execute(select(func.count(SecurityEvent.id)))
        total_events = total_events_res.scalar_one() or 0

        # Incidents by status
        active_res = await db.execute(
            select(func.count(Incident.id)).where(Incident.status.in_(["NEW", "TRIAGED", "INVESTIGATING", "CONTAINED"]))
        )
        active_incidents = active_res.scalar_one() or 0

        critical_res = await db.execute(
            select(func.count(Incident.id)).where(
                Incident.severity == "CRITICAL",
                Incident.status != "CLOSED"
            )
        )
        critical_incidents = critical_res.scalar_one() or 0

        high_res = await db.execute(
            select(func.count(Incident.id)).where(
                Incident.severity == "HIGH",
                Incident.status != "CLOSED"
            )
        )
        high_severity_incidents = high_res.scalar_one() or 0

        resolved_res = await db.execute(
            select(func.count(Incident.id)).where(Incident.status.in_(["RESOLVED", "CLOSED"]))
        )
        resolved_incidents = resolved_res.scalar_one() or 0

        # Distribution by attack category
        cat_stmt = select(Incident.attack_category, func.count(Incident.id)).group_by(Incident.attack_category)
        cat_res = await db.execute(cat_stmt)
        cat_dist = {row[0]: row[1] for row in cat_res.all()}

        # Distribution by severity
        sev_stmt = select(Incident.severity, func.count(Incident.id)).group_by(Incident.severity)
        sev_res = await db.execute(sev_stmt)
        sev_dist = {row[0]: row[1] for row in sev_res.all()}

        # Distribution by status
        stat_stmt = select(Incident.status, func.count(Incident.id)).group_by(Incident.status)
        stat_res = await db.execute(stat_stmt)
        status_dist = {row[0]: row[1] for row in stat_res.all()}

        # Recent incident activity timeline (last 6 items)
        rec_stmt = select(Incident).order_by(Incident.updated_at.desc()).limit(6)
        rec_res = await db.execute(rec_stmt)
        recent_activity = [
            {
                "id": inc.id,
                "title": inc.title,
                "severity": inc.severity,
                "status": inc.status,
                "timestamp": inc.updated_at.isoformat(),
                "attack_category": inc.attack_category,
                "event_count": inc.event_count
            }
            for inc in rec_res.scalars().all()
        ]

        event_timeline = await IncidentService._event_timeline(db)

        return {
            "event_timeline": event_timeline,
            "total_events": total_events,
            "active_incidents": active_incidents,
            "critical_incidents": critical_incidents,
            "high_severity_incidents": high_severity_incidents,
            "resolved_incidents": resolved_incidents,
            "attack_category_distribution": cat_dist,
            "severity_distribution": sev_dist,
            "status_distribution": status_dist,
            "recent_activity_timeline": recent_activity
        }

