import React, { useEffect, useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { clsx } from 'clsx';
import { ChevronLeft, ChevronRight, Crosshair, Loader2, Power, Radio, Search, Sparkles, Square, X, Zap } from 'lucide-react';
import { api } from '@/services/api/apiClient';
import type { WebLogStatus } from '@/types';
import { useSimulatable, type NotReadyThreat, type SimulatableThreat } from './useSimulatable';

/** "in 12 s" until the next live attack. */
function nextIn(nextAt: string | null | undefined, now: number): string | null {
  if (!nextAt) return null;
  const s = Math.max(0, Math.round((Date.parse(nextAt) - now) / 1000));
  return s <= 1 ? 'any moment' : `in ${s} s`;
}

/**
 * Live attack mode: runs the lab like production. Normal traffic flows and a random learned attack
 * arrives every few seconds from new addresses, so the team detects, opens incidents and emails alerts
 * without anyone clicking. Approved, sandboxed emulations only: synthetic lab telemetry.
 */
const LiveAttacks: React.FC<{ status: WebLogStatus | null; onStatus: (s: WebLogStatus) => void; available: number }> = ({ status, onStatus, available }) => {
  const c = status?.campaign;
  const on = !!c?.running;
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!on) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [on]);
  const toggle = useMutation({
    mutationFn: (running: boolean) => api.setLiveAttacks(running),
    onSuccess: (campaign) => {
      setError(null);
      if (status) onStatus({ ...status, campaign, running: campaign.running ? true : status.running });
      void api.getWebLogStatus().then(onStatus).catch(() => undefined);
    },
    onError: (e: Error) => setError(e.message),
  });
  const gap = c ? `${Math.round(c.min_gap_seconds)}–${Math.round(c.max_gap_seconds)} s` : '10–25 s';

  return (
    <div
      className={clsx(
        'rounded-xl border p-4 mb-4 flex flex-wrap items-start gap-4',
        on ? 'border-red-500/30 bg-red-500/[0.05]' : 'border-white/[0.08] bg-white/[0.02]',
      )}
    >
      <span className={clsx('grid place-items-center w-9 h-9 rounded-xl shrink-0', on ? 'bg-red-500/15 text-red-300' : 'bg-indigo-500/15 text-indigo-300')}>
        <Radio className={clsx('w-4 h-4', on && 'animate-pulse')} aria-hidden />
      </span>
      <div className="flex-1 min-w-[240px]">
        <h4 className="text-[13px] font-semibold text-white">Live attack mode</h4>
        <p className="mt-0.5 text-[12.5px] text-neutral-400 leading-relaxed">
          Runs the lab like a production network: normal web traffic flows, and every {gap} a random attack SENTRIX has learned
          arrives from new addresses. Watch the team detect it, open an incident and email the alert, with nobody clicking.
          Synthetic lab telemetry only.
        </p>
        {on && (
          <p role="status" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
            <span className="inline-flex items-center gap-1.5 font-medium text-red-300">
              <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" aria-hidden /> Live
            </span>
            <span className="text-neutral-300">{c?.launched ?? 0} attack{c?.launched === 1 ? '' : 's'} so far</span>
            {c?.last && (
              <span className="text-neutral-400">
                Last: <span className="text-neutral-200">{c.last.name}</span> · {c.last.records} requests from{' '}
                <span className="font-mono">{c.last.source_ips.slice(0, 2).join(', ')}{c.last.source_ips.length > 2 ? ` +${c.last.source_ips.length - 2}` : ''}</span>
              </span>
            )}
            {nextIn(c?.next_at, now) && <span className="text-neutral-500">Next attack {nextIn(c?.next_at, now)}</span>}
          </p>
        )}
        {error && <p role="alert" className="mt-2 text-[12px] text-red-300">{error}</p>}
      </div>
      <button
        type="button"
        onClick={() => toggle.mutate(!on)}
        disabled={toggle.isPending || (!on && available === 0)}
        aria-pressed={on}
        className={clsx(
          'inline-flex items-center gap-1.5 h-9 rounded-xl px-4 text-[12.5px] font-semibold transition-colors disabled:opacity-50 shrink-0',
          on ? 'border border-red-500/40 text-red-300 hover:bg-red-500/10' : 'bg-red-600 hover:bg-red-500 text-on-accent',
        )}
      >
        {toggle.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : on ? <Square className="w-3.5 h-3.5" aria-hidden /> : <Zap className="w-3.5 h-3.5" aria-hidden />}
        {on ? 'Stop live attacks' : 'Start live attacks'}
      </button>
    </div>
  );
};


export const PAGE_SIZE = 12;
type Filter = 'all' | 'new' | 'WEB' | 'EVENT';

const REASON: Record<NotReadyThreat['reason'], string> = {
  approval: 'waiting for your approval',
  'no-detection': 'no log detection learned yet, so no simulation',
  'not-built': 'no approved simulation yet',
};

/**
 * Every threat the red team can run, searchable, filterable and paged (the list grows with each
 * document trained). Threats learned in the last 48 hours carry a NEW tag and come first.
 */
export const ThreatPicker: React.FC<{
  threats: SimulatableThreat[];
  notReady: NotReadyThreat[];
  onLaunch: (key: string, name: string, surface: 'WEB' | 'EVENT') => void;
  launching: string | null;
  activeKey: string | null;
}> = ({ threats, notReady, onLaunch, launching, activeKey }) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(0);
  const [allBlocked, setAllBlocked] = useState(false);
  const newCount = threats.filter((t) => t.isNew).length;
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return threats.filter(
      (t) =>
        (filter === 'all' || (filter === 'new' ? t.isNew : t.surface === filter)) &&
        (!q || t.name.toLowerCase().includes(q) || t.key.toLowerCase().includes(q.replace(/\s+/g, '_'))),
    );
  }, [threats, query, filter]);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  useEffect(() => setPage(0), [query, filter]);
  const slice = shown.slice(current * PAGE_SIZE, current * PAGE_SIZE + PAGE_SIZE);
  const filters: { key: Filter; label: string; count: number }[] = [
    { key: 'all', label: 'All', count: threats.length },
    { key: 'new', label: 'New', count: newCount },
    { key: 'WEB', label: 'Web', count: threats.filter((t) => t.surface === 'WEB').length },
    { key: 'EVENT', label: 'Host & network', count: threats.filter((t) => t.surface === 'EVENT').length },
  ];
  const waiting = notReady.filter((t) => t.reason === 'approval');
  const blocked = notReady.filter((t) => t.reason !== 'approval');

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative flex-1 min-w-[220px] max-w-sm">
          <span className="sr-only">Search threats</span>
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-neutral-500" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${threats.length} threats…`}
            className="w-full h-8 rounded-lg border border-white/[0.1] bg-white/[0.02] pl-8 pr-7 text-[12.5px] text-white placeholder:text-neutral-500 focus:outline-none focus:border-red-500/50"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Clear search" className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-neutral-500 hover:text-white">
              <X className="w-3.5 h-3.5" aria-hidden />
            </button>
          )}
        </label>
        <div role="group" aria-label="Filter threats" className="flex flex-wrap items-center gap-1">
          {filters.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              aria-pressed={filter === f.key}
              disabled={f.count === 0 && f.key !== 'all'}
              className={clsx(
                'inline-flex items-center gap-1 rounded-lg px-2.5 h-8 text-[12px] font-medium border transition-colors disabled:opacity-40',
                filter === f.key ? 'border-red-500/50 bg-red-500/10 text-red-300' : 'border-white/[0.08] text-neutral-400 hover:text-white',
              )}
            >
              {f.key === 'new' && <Sparkles className="w-3 h-3" aria-hidden />}
              {f.label}
              <span className="tabular-nums text-neutral-500">{f.count}</span>
            </button>
          ))}
        </div>
      </div>

      {slice.length === 0 ? (
        <p className="text-[12.5px] text-neutral-500 py-2">No threat matches “{query}”.</p>
      ) : (
        <ul className="flex flex-wrap gap-2" aria-label="Learned threats">
          {slice.map((t) => {
            const busy = launching === t.key;
            const active = activeKey === t.key;
            return (
              <li key={t.key}>
                <button
                  type="button"
                  onClick={() => onLaunch(t.key, t.name, t.surface)}
                  disabled={busy}
                  aria-label={`Simulate ${t.name}`}
                  title={`${t.severity} · ${t.surface === 'EVENT' ? 'host & network events' : 'web access logs'} · ${t.detections} detections${t.isNew ? ' · learned recently' : ''}`}
                  className={clsx(
                    'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12.5px] font-medium transition-colors disabled:opacity-60',
                    active
                      ? 'border-red-500/60 bg-red-500/10 text-red-300'
                      : t.isNew
                        ? 'border-emerald-500/35 bg-emerald-500/[0.04] text-neutral-100 hover:border-red-500/40 hover:bg-red-500/5'
                        : 'border-white/[0.1] text-neutral-200 hover:border-red-500/40 hover:bg-red-500/5',
                  )}
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <Crosshair className="w-3.5 h-3.5 text-red-400" aria-hidden />}
                  {t.name}
                  {t.isNew && (
                    <span className="ml-0.5 rounded-full bg-emerald-500/15 px-1.5 py-px text-[9.5px] font-bold tracking-wide text-emerald-300" aria-label="newly learned">
                      NEW
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {pages > 1 && (
        <nav aria-label="Threat pages" className="mt-3 flex items-center gap-2 text-[12px] text-neutral-400">
          <button type="button" onClick={() => setPage(current - 1)} disabled={current === 0} aria-label="Previous page" className="p-1 rounded-md border border-white/[0.08] disabled:opacity-40 hover:text-white">
            <ChevronLeft className="w-3.5 h-3.5" aria-hidden />
          </button>
          <span className="tabular-nums">
            {current * PAGE_SIZE + 1}–{Math.min(shown.length, (current + 1) * PAGE_SIZE)} of {shown.length}
          </span>
          <button type="button" onClick={() => setPage(current + 1)} disabled={current >= pages - 1} aria-label="Next page" className="p-1 rounded-md border border-white/[0.08] disabled:opacity-40 hover:text-white">
            <ChevronRight className="w-3.5 h-3.5" aria-hidden />
          </button>
        </nav>
      )}

      {(waiting.length > 0 || blocked.length > 0) && (
        <div className="mt-3 space-y-1 text-[12px] text-neutral-500" aria-label="Learned threats not ready to simulate">
          {waiting.length > 0 && (
            <p>
              <span className="text-amber-300">{waiting.length} waiting for your approval</span> before the red team can run {waiting.length === 1 ? 'it' : 'them'}:{' '}
              {waiting.map((t) => t.name).join(', ')} ·{' '}
              <Link to="/knowledge/detections" className="text-indigo-300 hover:underline">review</Link>
            </p>
          )}
          {blocked.length > 0 && (
            <p>
              Learned but not simulatable yet:{' '}
              {(allBlocked ? blocked : blocked.slice(0, 3)).map((t, i) => (
                <span key={t.key}>
                  {i > 0 && ', '}
                  <span className="text-neutral-300">{t.name}</span>
                  {t.isNew && <> <span className="text-[9.5px] font-bold text-emerald-300">NEW</span></>} ({REASON[t.reason]})
                </span>
              ))}
              {blocked.length > 3 && (
                <button type="button" onClick={() => setAllBlocked((v) => !v)} className="ml-1.5 text-indigo-300 hover:underline">
                  {allBlocked ? 'show less' : `+${blocked.length - 3} more`}
                </button>
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
};

/**
 * One row under the 3D office: every learned threat as a button. Clicking one makes the red-team
 * character run it (approved, sandboxed emulation: synthetic lab telemetry only).
 */
export const SimulateBar: React.FC<{
  onLaunch: (key: string, name: string, surface: 'WEB' | 'EVENT') => void;
  launching: string | null;
  activeKey: string | null;
  status: WebLogStatus | null;
  onStatus: (s: WebLogStatus) => void;
}> = ({ onLaunch, launching, activeKey, status, onStatus }) => {
  const { threats, notReady, loading } = useSimulatable();
  const [error, setError] = useState<string | null>(null);
  const traffic = useMutation({
    mutationFn: (running: boolean) => api.controlWebLogs({ running }),
    onSuccess: onStatus,
    onError: (e: Error) => setError(e.message),
  });
  const running = !!status?.running;
  const webThreats = threats.filter((t) => t.surface === 'WEB').length;

  return (
    <section aria-label="Simulate a learned threat" className="rounded-2xl border border-white/[0.07] bg-panel px-5 py-4">
      <div className="flex flex-wrap items-center gap-3 mb-3">
        <h3 className="text-[13px] font-semibold text-white">Simulate attacks</h3>
        <button
          type="button"
          onClick={() => traffic.mutate(!running)}
          disabled={traffic.isPending}
          aria-pressed={running}
          className={clsx(
            'ml-auto inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium',
            running ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' : 'border-white/[0.12] text-neutral-300 hover:text-white',
          )}
          title="Normal background web traffic the team monitors"
        >
          <Power className="w-3.5 h-3.5" aria-hidden /> {running ? 'Background traffic on' : 'Background traffic off'}
        </button>
      </div>
      {!loading && threats.length > 0 && <LiveAttacks status={status} onStatus={onStatus} available={webThreats} />}
      {!loading && threats.length > 0 && (
        <p className="mb-2 text-[12px] text-neutral-500">Or run one threat yourself: the red team runs it in the lab and the team detects it live.</p>
      )}
      {loading ? (
        <p className="text-[13px] text-neutral-500">Loading learned threats…</p>
      ) : threats.length === 0 ? (
        <p className="text-[13px] text-neutral-400">
          No threat is ready yet. Train a document in <Link to="/knowledge" className="text-indigo-300 hover:underline">Knowledge Base</Link> and approve its simulation.
        </p>
      ) : (
        <ThreatPicker threats={threats} notReady={notReady} onLaunch={onLaunch} launching={launching} activeKey={activeKey} />
      )}
      {error && <p role="alert" className="mt-2 text-[12px] text-red-300">{error}</p>}
    </section>
  );
};
