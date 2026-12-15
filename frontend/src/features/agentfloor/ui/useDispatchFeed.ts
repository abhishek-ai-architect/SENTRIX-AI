import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/services/api/apiClient';
import type { NotificationActivity } from '@/types';
import type { DispatchInfo } from '../soc';

/**
 * Turn the notification activity feed into floor dispatches the office has not acted out yet.
 * Alert emails (sent or refused) always play; new CRITICAL/HIGH reports play as "filed" only while
 * email is off, so a report that is also emailed is never acted out twice.
 */
export function newDispatches(a: NotificationActivity, seen: Set<string>): DispatchInfo[] {
  const out: DispatchInfo[] = [];
  for (const d of a.deliveries) {
    const id = `mail:${d.id}:${d.status}`;
    if (seen.has(id) || (d.status !== 'SENT' && d.status !== 'FAILED')) continue;
    seen.add(id);
    out.push({
      id,
      kind: d.kind === 'REPEAT_ALERT' ? 'REPEAT_ALERT' : 'INCIDENT_ALERT',
      severity: d.severity,
      threat: d.threat_name ?? 'Attack',
      incident: d.incident_id,
      outcome: d.status === 'SENT' ? 'SENT' : 'FAILED',
      recipients: d.recipients,
      detections: d.detections ?? null,
      errorKind: d.error_kind ?? null,
      at: d.at,
    });
  }
  if (!a.email.enabled) {
    for (const r of a.reports) {
      const id = `report:${r.id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        kind: 'REPORT',
        severity: r.severity,
        threat: r.threat_name ?? 'Attack',
        incident: r.incident_id,
        outcome: 'FILED',
        recipients: 0,
        source: r.source_ips[0] ?? null,
        at: r.at,
      });
    }
  }
  return out.sort((x, y) => (x.at ?? '').localeCompare(y.at ?? ''));
}

/** Polls what the notification service did (every few seconds) and reports new dispatches once. */
export function useDispatchFeed(onDispatch: (d: DispatchInfo) => void) {
  const seen = useRef<Set<string> | null>(null);
  const cb = useRef(onDispatch);
  cb.current = onDispatch;
  const { data } = useQuery({
    queryKey: ['notificationActivity'],
    queryFn: () => api.getNotificationActivity(15),
    refetchInterval: 6000,
    refetchIntervalInBackground: false,
    retry: false,
  });
  useEffect(() => {
    if (!data) return;
    if (seen.current === null) {
      // what already happened before the page opened is history, not something to act out
      seen.current = new Set();
      newDispatches(data, seen.current);
      return;
    }
    for (const d of newDispatches(data, seen.current)) cb.current(d);
  }, [data]);
  return data;
}
