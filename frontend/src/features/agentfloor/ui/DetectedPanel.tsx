import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { Loader2, Mail, MailWarning, MailX, MapPin, Radar } from 'lucide-react';
import { api } from '@/services/api/apiClient';
import type { Incident, NotificationActivity } from '@/types';
import { AttackDetailsModal } from './AttackDetailsModal';

const SEV_DOT: Record<string, string> = { CRITICAL: 'bg-red-500', HIGH: 'bg-orange-500', MEDIUM: 'bg-amber-500', LOW: 'bg-sky-500', INFO: 'bg-neutral-500' };
const SEV_TEXT: Record<string, string> = { CRITICAL: 'text-red-300', HIGH: 'text-orange-300', MEDIUM: 'text-amber-300', LOW: 'text-sky-300', INFO: 'text-neutral-400' };
const WINDOW_MINUTES = 60;
/** The notification worker sends within ~20 s; until then a qualifying incident is "Sending…", not "Not emailed". */
const SENDING_WINDOW_MS = 90_000;

function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return `${Math.floor(s / 3600)} h ago`;
}

type Mailed = { icon: React.ReactNode; label: string; tone: string };

/** Whether an alert email went out for an incident, in words. `createdAt` lets a brand-new incident
 *  read "Sending…" while the notification worker picks it up. */
export function emailStatus(incidentId: string, activity: NotificationActivity | undefined, createdAt?: string, now = Date.now()): Mailed {
  if (!activity?.email.enabled) return { icon: <MailX className="w-3.5 h-3.5" aria-hidden />, label: 'Email off', tone: 'text-neutral-500' };
  const d = activity.deliveries.find((x) => x.incident_id === incidentId);
  if (!d && createdAt && now - Date.parse(createdAt) < SENDING_WINDOW_MS) {
    return { icon: <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />, label: 'Sending…', tone: 'text-sky-300' };
  }
  if (!d) return { icon: <Mail className="w-3.5 h-3.5" aria-hidden />, label: 'Not emailed', tone: 'text-neutral-500' };
  if (d.status === 'SENT') return { icon: <Mail className="w-3.5 h-3.5" aria-hidden />, label: 'Emailed', tone: 'text-emerald-300' };
  if (d.status === 'SKIPPED') return { icon: <MailX className="w-3.5 h-3.5" aria-hidden />, label: 'No recipient', tone: 'text-amber-300' };
  return { icon: <MailWarning className="w-3.5 h-3.5" aria-hidden />, label: 'Email failed', tone: 'text-red-300' };
}

/** The threats SENTRIX detected in the last hour, newest first, with whether the alert was emailed. */
export const DetectedPanel: React.FC = () => {
  const { data: page } = useQuery({
    queryKey: ['incidents', { floor: true }],
    queryFn: () => api.getIncidents({ page: 1, page_size: 8 }),
    refetchInterval: 5000,
  });
  const { data: activity } = useQuery({
    queryKey: ['notificationActivity', { minutes: WINDOW_MINUTES }],
    queryFn: () => api.getNotificationActivity(WINDOW_MINUTES),
    refetchInterval: 6000,
    retry: false,
  });
  const now = Date.now();
  const recent: Incident[] = (page?.items ?? []).filter((i) => now - Date.parse(i.updated_at) < WINDOW_MINUTES * 60_000);
  const ips = [...new Set(recent.map((i) => i.source_ip).filter((x): x is string => !!x))].sort();
  const { data: geo } = useQuery({
    queryKey: ['ipSummaries', ips],
    queryFn: () => api.getIpSummaries(ips),
    enabled: ips.length > 0,
    staleTime: 5 * 60_000,
  });
  const [open, setOpen] = useState<Incident | null>(null);

  return (
    <section aria-label="Detected" className="rounded-2xl border border-white/[0.07] bg-panel p-5 flex flex-col min-h-0">
      <div className="flex items-center justify-between mb-3">
        <h3 className="flex items-center gap-2 text-[13px] font-semibold text-white">
          <Radar className="w-4 h-4 text-orange-300" aria-hidden /> Detected
        </h3>
        <span className="text-[11px] text-neutral-500">last hour</span>
      </div>
      {recent.length === 0 ? (
        <p className="text-[13px] text-neutral-400 leading-relaxed">Nothing detected in the last hour. Simulate a threat below and it shows up here within seconds.</p>
      ) : (
        <ul className="space-y-2 overflow-y-auto -mr-2 pr-2" aria-label="Detected threats">
          {recent.map((i) => {
            const mail = emailStatus(i.id, activity, i.created_at, now);
            const where = i.source_ip ? geo?.[i.source_ip] : null;
            return (
              <li key={i.id}>
                <button
                  type="button"
                  onClick={() => setOpen(i)}
                  aria-label={`Details of ${i.title}`}
                  className="block w-full text-left rounded-xl border border-white/[0.06] hover:border-white/[0.14] hover:bg-white/[0.02] px-3 py-2.5 transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <span className={clsx('w-2 h-2 rounded-full shrink-0', SEV_DOT[i.severity] ?? SEV_DOT.INFO)} aria-hidden />
                    <span className="text-[13px] font-medium text-neutral-100 truncate flex-1">{i.title.replace(/ from \S+$/, '')}</span>
                    <span className={clsx('text-[11px] font-semibold', SEV_TEXT[i.severity] ?? SEV_TEXT.INFO)}>{i.severity}</span>
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-[11.5px] text-neutral-500 min-w-0">
                    <span className="font-mono text-neutral-300">{i.source_ip ?? '—'}</span>
                    {where && (
                      <span className="inline-flex items-center gap-1 truncate" title={where.simulated ? 'Simulated GeoIP (lab address)' : undefined}>
                        <MapPin className="w-3 h-3 shrink-0" aria-hidden />
                        {where.country_code && <span className="font-semibold text-neutral-400">{where.country_code}</span>}
                        <span className="truncate">{where.city ?? where.country}</span>
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-3 text-[11.5px] text-neutral-500">
                    <span>{ago(i.updated_at, now)}</span>
                    <span>{i.event_count} detections</span>
                    <span className={clsx('ml-auto inline-flex items-center gap-1', mail.tone)}>{mail.icon}{mail.label}</span>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <AttackDetailsModal
        incident={open}
        email={open ? emailStatus(open.id, activity, open.created_at, now) : null}
        onClose={() => setOpen(null)}
      />
    </section>
  );
};
