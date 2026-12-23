import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { clsx } from 'clsx';
import { ArrowRight, Globe2, Info, Loader2, MapPin, Network, ShieldAlert, Activity } from 'lucide-react';
import { PremiumModal } from '@/components/ui/PremiumModal';
import { api } from '@/services/api/apiClient';
import type { Incident, IpGeo } from '@/types';

const SEV_TEXT: Record<string, string> = { CRITICAL: 'text-red-300', HIGH: 'text-orange-300', MEDIUM: 'text-amber-300', LOW: 'text-sky-300', INFO: 'text-neutral-400' };

/** "Amsterdam, North Holland, Netherlands" */
export function placeOf(g: Pick<IpGeo, 'city' | 'region' | 'country'> | null | undefined): string | null {
  if (!g) return null;
  const parts = [g.city, g.region && g.region !== g.city ? g.region : null, g.country].filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}

const time = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString() : '—');

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="grid grid-cols-[120px_1fr] gap-3 py-1.5 text-[12.5px]">
    <dt className="text-neutral-500">{label}</dt>
    <dd className="text-neutral-200 min-w-0 break-words">{children}</dd>
  </div>
);

const Section: React.FC<{ title: string; icon: React.ReactNode; children: React.ReactNode }> = ({ title, icon, children }) => (
  <section aria-label={title} className="rounded-xl border border-white/[0.07] p-4">
    <h4 className="mb-2 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-neutral-400">
      {icon}
      {title}
    </h4>
    {children}
  </section>
);

const Top: React.FC<{ items: { value: string; count: number }[]; mono?: boolean }> = ({ items, mono }) =>
  items.length ? (
    <ul className="space-y-0.5">
      {items.map((x) => (
        <li key={x.value} className="flex gap-2">
          <span className={clsx('truncate', mono && 'font-mono text-[11.5px]')} title={x.value}>{x.value}</span>
          <span className="ml-auto shrink-0 text-neutral-500 tabular-nums">×{x.count}</span>
        </li>
      ))}
    </ul>
  ) : (
    <span className="text-neutral-500">—</span>
  );

/** Everything known about one detected attack: the threat, the attacker's address and what it did. */
export const AttackDetailsModal: React.FC<{ incident: Incident | null; email: { label: string; tone: string } | null; onClose: () => void }> = ({ incident, email, onClose }) => {
  const ip = incident?.source_ip ?? null;
  const { data, isLoading, error } = useQuery({
    queryKey: ['ipIntel', ip],
    queryFn: () => api.getIpIntel(ip as string),
    enabled: !!ip,
    refetchInterval: 10000,
  });
  const g = data?.geo;
  const a = data?.activity;
  const rep = g?.reputation;

  return (
    <PremiumModal isOpen={!!incident} onClose={onClose} title={incident ? incident.title.replace(/ from \S+$/, '') : ''} maxWidth="3xl">
      {incident && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px]">
            <span className={clsx('font-semibold', SEV_TEXT[incident.severity] ?? SEV_TEXT.INFO)}>{incident.severity}</span>
            <span className="text-neutral-400">{incident.id}</span>
            {incident.mitre_technique && <span className="font-mono text-neutral-400">{incident.mitre_technique}</span>}
            <span className="text-neutral-400">{incident.attack_category?.replace(/_/g, ' ')}</span>
            <span className="text-neutral-400">{incident.event_count} detections</span>
            {email && <span className={email.tone}>{email.label}</span>}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <Section title="Attacker" icon={<Globe2 className="w-3.5 h-3.5" aria-hidden />}>
              <dl>
                <Row label="IP address"><span className="font-mono">{ip ?? '—'}</span>{g?.version ? <span className="text-neutral-500"> · IPv{g.version}</span> : null}</Row>
                {isLoading ? (
                  <p className="flex items-center gap-2 py-2 text-[12.5px] text-neutral-500"><Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> Looking up the address…</p>
                ) : error ? (
                  <p role="alert" className="py-2 text-[12.5px] text-red-300">{(error as Error).message}</p>
                ) : g ? (
                  <>
                    <Row label="Location">
                      <span className="inline-flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-neutral-500" aria-hidden />
                        {placeOf(g) ?? (g.scope === 'internal' ? 'Internal network' : 'Unknown')}
                        {g.country_code && <span className="rounded bg-white/[0.06] px-1.5 py-px text-[10.5px] font-semibold text-neutral-300">{g.country_code}</span>}
                      </span>
                    </Row>
                    {g.latitude != null && g.longitude != null && <Row label="Coordinates"><span className="font-mono">{g.latitude.toFixed(2)}, {g.longitude.toFixed(2)}</span></Row>}
                    {g.timezone && <Row label="Time zone">{g.timezone}</Row>}
                    {g.org && <Row label="Network owner">{g.org}{g.asn ? <span className="text-neutral-500"> · {g.asn}</span> : null}</Row>}
                    {g.network && <Row label="Network"><span className="font-mono">{g.network}</span></Row>}
                    <Row label="Reputation">
                      {rep ? (
                        <span className="flex flex-col gap-1.5">
                          <span className="flex items-center gap-2">
                            <span className={clsx('font-semibold capitalize', rep.verdict === 'malicious' ? 'text-red-300' : rep.verdict === 'suspicious' ? 'text-amber-300' : 'text-neutral-300')}>{rep.verdict}</span>
                            <span className="text-neutral-500 tabular-nums">{rep.score}/100</span>
                          </span>
                          <span className="h-1.5 w-full rounded-full bg-white/[0.06]" aria-hidden>
                            <span className={clsx('block h-full rounded-full', rep.score >= 80 ? 'bg-red-500' : rep.score >= 50 ? 'bg-amber-500' : 'bg-emerald-500')} style={{ width: `${rep.score}%` }} />
                          </span>
                          {rep.tags.length > 0 && (
                            <span className="flex flex-wrap gap-1">
                              {rep.tags.map((t) => <span key={t} className="rounded-md border border-white/[0.08] px-1.5 py-px text-[11px] text-neutral-300">{t}</span>)}
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="text-neutral-500">No reputation data</span>
                      )}
                    </Row>
                    {g.note && (
                      <p className="mt-2 flex gap-1.5 text-[11.5px] leading-relaxed text-neutral-500">
                        <Info className="w-3.5 h-3.5 shrink-0 mt-px" aria-hidden /> {g.note}
                      </p>
                    )}
                  </>
                ) : null}
              </dl>
            </Section>

            <Section title={`What it did (last ${data?.window_hours ?? 24} h)`} icon={<Activity className="w-3.5 h-3.5" aria-hidden />}>
              {a ? (
                <dl>
                  <Row label="Requests"><span className="tabular-nums">{a.requests}</span> <span className="text-neutral-500">in {a.events} security event{a.events === 1 ? '' : 's'}</span></Row>
                  <Row label="First seen">{time(a.first_seen)}</Row>
                  <Row label="Last seen">{time(a.last_seen)}</Row>
                  <Row label="Detections"><Top items={a.signatures} /></Row>
                  <Row label="Targeted paths"><Top items={a.paths} mono /></Row>
                  <Row label="Methods · status">
                    {[...a.methods, ...a.status_codes].map((m) => `${m.value} ×${m.count}`).join(' · ') || '—'}
                  </Row>
                  <Row label="Target"><Top items={a.targets} mono /></Row>
                  <Row label="User agent"><Top items={a.user_agents} /></Row>
                </dl>
              ) : (
                <p className="text-[12.5px] text-neutral-500">{isLoading ? 'Loading…' : 'No activity recorded.'}</p>
              )}
            </Section>
          </div>

          {a && a.samples.length > 0 && (
            <Section title="Sample requests" icon={<Network className="w-3.5 h-3.5" aria-hidden />}>
              <ul className="space-y-1 font-mono text-[11.5px]">
                {a.samples.map((s, i) => (
                  <li key={i} className="flex gap-3 text-neutral-300">
                    <span className="text-neutral-500 shrink-0">{new Date(s.at).toLocaleTimeString()}</span>
                    <span className="shrink-0">{s.method}</span>
                    <span className="truncate" title={s.path + (s.query ? `?${s.query}` : '')}>{s.path}{s.query ? `?${s.query}` : ''}</span>
                    <span className={clsx('ml-auto shrink-0', (s.status ?? 0) >= 500 ? 'text-red-300' : (s.status ?? 0) >= 400 ? 'text-amber-300' : 'text-neutral-400')}>{s.status}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {data && data.incidents.length > 1 && (
            <Section title="Other incidents from this address" icon={<ShieldAlert className="w-3.5 h-3.5" aria-hidden />}>
              <ul className="space-y-1 text-[12.5px]">
                {data.incidents.filter((x) => x.id !== incident.id).slice(0, 4).map((x) => (
                  <li key={x.id} className="flex gap-3">
                    <Link to={`/incidents/${x.id}`} className="text-indigo-300 hover:underline truncate">{x.title.replace(/ from \S+$/, '')}</Link>
                    <span className={clsx('ml-auto shrink-0 text-[11px] font-semibold', SEV_TEXT[x.severity] ?? SEV_TEXT.INFO)}>{x.severity}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <div className="flex justify-end gap-2">
            <Link to={`/incidents/${incident.id}`} className="inline-flex items-center gap-1.5 h-9 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 text-[12.5px] font-semibold text-on-accent">
              Open incident <ArrowRight className="w-3.5 h-3.5" aria-hidden />
            </Link>
          </div>
        </div>
      )}
    </PremiumModal>
  );
};
