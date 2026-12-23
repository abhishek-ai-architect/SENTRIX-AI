"""The dashboard's detection timeline is real data: events per hour over the last 24 h, zero-filled."""
from datetime import datetime, timezone

import pytest

from app.incidents.service import IncidentService


class _Res:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


class _Db:
    def __init__(self, rows):
        self.rows = rows
        self.statements = []

    async def execute(self, stmt):
        self.statements.append(str(stmt))
        return _Res(self.rows)


@pytest.mark.asyncio
async def test_event_timeline_buckets_last_24_hours_and_fills_gaps():
    now = datetime(2026, 12, 23, 14, 37, tzinfo=timezone.utc)
    db = _Db([
        (datetime(2026, 12, 23, 14, 0, tzinfo=timezone.utc), 20),
        (datetime(2026, 12, 23, 9, 0), 3),  # naive timestamps are UTC
        (datetime(2026, 12, 20, 9, 0, tzinfo=timezone.utc), 99),  # outside the window: ignored
    ])
    points = await IncidentService._event_timeline(db, now=now)
    assert len(points) == 24
    assert points[0]["timestamp"] == "2026-12-22T15:00:00+00:00"
    assert points[-1] == {"timestamp": "2026-12-23T14:00:00+00:00", "count": 20}
    by_ts = {p["timestamp"]: p["count"] for p in points}
    assert by_ts["2026-12-23T09:00:00+00:00"] == 3
    assert sum(by_ts.values()) == 23
    assert "date_trunc" in db.statements[0]
