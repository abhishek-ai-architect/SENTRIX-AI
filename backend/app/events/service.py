from datetime import datetime, timezone
import math
from typing import List, Optional, Tuple
import uuid
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.detection.engine import DetectionEngine
from app.events.schemas import SecurityEventCreate
from app.models.event import SecurityEvent
from app.models.incident import Incident
from app.realtime.publisher import RealtimePublisher


class EventService:
    @staticmethod
    async def _annotate_learned(event_in: SecurityEventCreate):
        """Run learned signatures and IOCs over the event (unless its producer already did)."""
        from types import SimpleNamespace

        from app.learning.matcher import matcher
        from app.learning.normalize import event_fields

        payload = dict(event_in.payload_json or {})
        if "learned_detections" in payload:
            return payload
        try:
            await matcher.refresh_if_stale()
            probe = SimpleNamespace(signature_name=event_in.signature_name, payload_json=payload,
                                    source_ip=event_in.source_ip, destination_ip=event_in.destination_ip)
            detections = matcher.match(event_fields(probe))
        except Exception:  # learning must never block ingestion
            return payload
        if detections:
            payload["learned_detections"] = [d.to_dict() for d in detections]
        return payload

    @staticmethod
    async def ingest_event(
        db: AsyncSession,
        event_in: SecurityEventCreate
    ) -> Tuple[SecurityEvent, Optional[Incident]]:
        """Persist a security event, execute detection rules, and broadcast via WebSockets."""
        payload = await EventService._annotate_learned(event_in)
        event = SecurityEvent(
            id=str(uuid.uuid4()),
            timestamp=datetime.now(timezone.utc),
            event_type=event_in.event_type,
            source_ip=event_in.source_ip,
            destination_ip=event_in.destination_ip,
            protocol=event_in.protocol,
            port=event_in.port,
            severity=event_in.severity,
            mitre_technique_id=event_in.mitre_technique_id,
            signature_name=event_in.signature_name,
            payload_json=payload,
            is_simulated=event_in.is_simulated
        )
        db.add(event)
        await db.commit()
        await db.refresh(event)

        # Broadcast event ingestion immediately
        await RealtimePublisher.publish(
            channel="events",
            message_type="SECURITY_EVENT_INGESTED",
            data={
                "id": event.id,
                "timestamp": event.timestamp.isoformat(),
                "event_type": event.event_type,
                "source_ip": event.source_ip,
                "destination_ip": event.destination_ip,
                "protocol": event.protocol,
                "port": event.port,
                "severity": event.severity,
                "mitre_technique_id": event.mitre_technique_id,
                "signature_name": event.signature_name
            }
        )

        # Run correlation / detection engine
        incident = await DetectionEngine.process_event(db, event)
        if incident:
            from app.notifications.service import kick_email_dispatch

            await kick_email_dispatch()
            await RealtimePublisher.publish(
                channel="incidents",
                message_type="INCIDENT_UPDATED" if incident.event_count > 1 else "INCIDENT_CREATED",
                data={
                    "id": incident.id,
                    "title": incident.title,
                    "severity": incident.severity,
                    "status": incident.status,
                    "attack_category": incident.attack_category,
                    "event_count": incident.event_count,
                    "source_ip": incident.source_ip,
                    "updated_at": incident.updated_at.isoformat()
                }
            )

        return event, incident

    @staticmethod
    async def list_events(
        db: AsyncSession,
        page: int = 1,
        page_size: int = 25,
        severity: Optional[str] = None,
        event_type: Optional[str] = None,
        search: Optional[str] = None
    ) -> Tuple[List[SecurityEvent], int, int]:
        """Paginated event queries with server-side filtering."""
        query = select(SecurityEvent)
        count_query = select(func.count(SecurityEvent.id))

        if severity:
            query = query.where(SecurityEvent.severity == severity.upper())
            count_query = count_query.where(SecurityEvent.severity == severity.upper())

        if event_type:
            query = query.where(SecurityEvent.event_type == event_type)
            count_query = count_query.where(SecurityEvent.event_type == event_type)

        if search:
            search_pattern = f"%{search}%"
            filter_cond = (
                (SecurityEvent.source_ip.ilike(search_pattern)) |
                (SecurityEvent.destination_ip.ilike(search_pattern)) |
                (SecurityEvent.signature_name.ilike(search_pattern)) |
                (SecurityEvent.event_type.ilike(search_pattern)) |
                (SecurityEvent.mitre_technique_id.ilike(search_pattern))
            )
            query = query.where(filter_cond)
            count_query = count_query.where(filter_cond)

        # Count total
        total_res = await db.execute(count_query)
        total = total_res.scalar_one() or 0
        total_pages = math.ceil(total / page_size) if total > 0 else 1

        # Ordering & offset
        offset = (page - 1) * page_size
        query = query.order_by(SecurityEvent.timestamp.desc()).offset(offset).limit(page_size)

        result = await db.execute(query)
        items = list(result.scalars().all())

        return items, total, total_pages

