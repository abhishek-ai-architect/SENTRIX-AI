/**
 * What the stand-up talks about: the latest incidents (with what happened to their alert email) and
 * the threats learned recently, from the same queries the floor's panels already poll.
 */
import type { Incident, NotificationActivity, ThreatSummary } from '../../types';
import type { SocIncident, SocLearned } from './soc';

const DAY = 86_400_000;
const SENDING_MS = 90_000;

/** Incidents updated in the last 24 h, newest first, with their email outcome. */
export function recentIncidents(items: Incident[] | undefined, activity: NotificationActivity | undefined, now = Date.now()): SocIncident[] {
  return (items ?? [])
    .filter((i) => now - Date.parse(i.updated_at) < DAY)
    .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
    .slice(0, 5)
    .map((i) => {
      let email: SocIncident['email'] = 'unknown';
      if (activity) {
        const d = activity.deliveries.find((x) => x.incident_id === i.id);
        if (!activity.email.enabled) email = 'off';
        else if (d) email = d.status === 'SENT' ? 'sent' : 'failed';
        else if (now - Date.parse(i.created_at) < SENDING_MS) email = 'sending';
        // older than the activity window: we cannot tell, so the Judge says nothing about it
        else email = now - Date.parse(i.created_at) < 60 * 60_000 ? 'none' : 'unknown';
      }
      return {
        id: i.id,
        // titles read "SQL injection from 203.0.113.9": the source IP is its own field
        threat: i.title.replace(/^(Detected|Learned detection):\s*/i, '').replace(/\s+from\s+[0-9a-f.:]+$/i, ''),
        ip: i.source_ip ?? null,
        severity: i.severity,
        status: i.status,
        technique: i.mitre_technique ?? null,
        events: i.event_count,
        agoMin: Math.max(0, (now - Date.parse(i.updated_at)) / 60_000),
        email,
      };
    });
}

/** Threats learned from documents in the last 7 days, newest first. */
export function recentlyLearned(threats: ThreatSummary[] | undefined, docTitles: Record<string, string> = {}, now = Date.now()): SocLearned[] {
  return (threats ?? [])
    .filter((t) => t.source === 'LEARNED' && now - Date.parse(t.created_at) < 7 * DAY)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, 5)
    .map((t) => ({
      name: t.name,
      agoHours: Math.max(0, (now - Date.parse(t.created_at)) / 3_600_000),
      source: (t.first_document_id && docTitles[t.first_document_id]) || null,
      detections: t.detectable_patterns || 0,
      simulatable: Object.values(t.emulations ?? {}).some((s) => !!s?.approved),
      technique: t.mitre_technique,
    }));
}
