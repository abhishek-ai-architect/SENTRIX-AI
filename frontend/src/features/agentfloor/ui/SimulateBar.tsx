import React, { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { clsx } from 'clsx';
import { Crosshair, Loader2, Power, Radio, Square, Zap } from 'lucide-react';
import { api } from '@/services/api/apiClient';
import type { WebLogStatus } from '@/types';
import { useSimulatable } from './useSimulatable';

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
  const { threats, loading } = useSimulatable();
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
        <ul className="flex flex-wrap gap-2" aria-label="Learned threats">
          {threats.map((t) => {
            const busy = launching === t.key;
            const active = activeKey === t.key;
            return (
              <li key={t.key}>
                <button
                  type="button"
                  onClick={() => onLaunch(t.key, t.name, t.surface)}
                  disabled={busy}
                  aria-label={`Simulate ${t.name}`}
                  title={`${t.severity} · ${t.surface === 'EVENT' ? 'host & network events' : 'web access logs'} · ${t.detections} detections`}
                  className={clsx(
                    'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12.5px] font-medium transition-colors disabled:opacity-60',
                    active ? 'border-red-500/60 bg-red-500/10 text-red-300' : 'border-white/[0.1] text-neutral-200 hover:border-red-500/40 hover:bg-red-500/5',
                  )}
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <Crosshair className="w-3.5 h-3.5 text-red-400" aria-hidden />}
                  {t.name}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {error && <p role="alert" className="mt-2 text-[12px] text-red-300">{error}</p>}
    </section>
  );
};
