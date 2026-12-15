import React, { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { clsx } from 'clsx';
import { Crosshair, Loader2, Power, ShieldQuestion, Skull } from 'lucide-react';
import { api } from '@/services/api/apiClient';
import type { WebLogStatus } from '@/types';

/**
 * Red team: launch a learned threat against the lab from the Agent Floor (the same burst as the
 * /logs traffic simulator). The attacker types it on their laptop, the records stream into the
 * SOC feed, and the agents detect it with the patterns they learned. Synthetic lab telemetry only.
 */
export const SimulatePanel: React.FC<{
  status: WebLogStatus | null;
  onStatus: (s: WebLogStatus) => void;
  /** Launches the attack (burst + the red team on the floor). */
  onLaunch: (key: string, name: string, surface: 'WEB' | 'EVENT') => void;
  launching: string | null;
  activeKey: string | null;
  /** Threats whose emulation waits for an administrator's approval. */
  pending?: { key: string; name: string }[];
  onReview?: (key: string) => void;
}> = ({ status, onStatus, onLaunch, launching, activeKey, pending = [], onReview }) => {
  const [error, setError] = useState<string | null>(null);
  const { data: scenarios = [], isLoading } = useQuery({
    queryKey: ['weblogScenarios', { floor: true }],
    queryFn: () => api.getWebLogScenarios(),
    refetchInterval: 20_000,
  });
  // Event-surface threats (host and network telemetry) run through the event simulator.
  const { data: eventScenarios = [], isLoading: eventsLoading } = useQuery({
    queryKey: ['simulatorScenarios', { floor: true }],
    queryFn: () => api.getSimulatorScenarios(),
    refetchInterval: 20_000,
  });
  const attacks = useMemo(() => {
    const out = new Map<string, { key: string; name: string; description: string; severity: string; mitre: string | null;
      category: string; detectable_patterns: number; surface: 'WEB' | 'EVENT' }>();
    for (const s of scenarios) {
      if (!s.operational && s.learned) out.set(s.key, { ...s, mitre: s.mitre ?? null, detectable_patterns: s.detectable_patterns ?? 0, surface: 'WEB' });
    }
    for (const s of eventScenarios) {
      if (s.learned && !out.has(s.key)) out.set(s.key, { ...s, detectable_patterns: s.detectable_patterns ?? 0, surface: 'EVENT' });
    }
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [scenarios, eventScenarios]);
  const locked = scenarios.filter((s) => !s.operational && !s.learned && !attacks.some((a) => a.key === s.key)).length;

  const traffic = useMutation({
    mutationFn: (running: boolean) => api.controlWebLogs({ running }),
    onSuccess: onStatus,
    onError: (e: Error) => setError(e.message),
  });
  const running = !!status?.running;

  return (
    <section className="rounded-xl border border-[#ff4d4f]/20 bg-[#140b0e] p-2.5" aria-label="Simulate a learned threat">
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <Skull className="w-4 h-4 text-[#ff6b6e]" aria-hidden />
        <h3 className="text-[12px] font-semibold text-[#ffd0d0]">Red team · simulate a learned threat</h3>
        <span className="text-[10.5px] text-neutral-500">The attacker runs it in the lab; watch the agents catch it.</span>
        <button
          type="button"
          onClick={() => traffic.mutate(!running)}
          disabled={traffic.isPending}
          className={clsx(
            'ml-auto inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-medium',
            running ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20' : 'border-white/15 text-neutral-300 hover:text-white',
          )}
          aria-pressed={running}
          title={running ? 'Stop the background web traffic' : 'Start background web traffic: the agents monitor it from their desks'}
        >
          <Power className="w-3 h-3" aria-hidden /> {running ? `Live traffic on · ${status?.rate_per_second ?? 0}/s` : 'Live traffic off'}
        </button>
      </div>
      {isLoading && eventsLoading ? (
        <p className="text-[11px] text-neutral-500">Loading learned threats…</p>
      ) : attacks.length === 0 ? (
        <p className="text-[11px] text-neutral-400">
          No learned attack yet{locked ? ` (${locked} locked until SENTRIX learns them)` : ''}. Train a knowledge document and approve its emulation to unlock it here.
        </p>
      ) : (
        <ul className="flex gap-1.5 overflow-x-auto pb-1" aria-label="Learned threats">
          {attacks.map((s) => {
            const active = activeKey === s.key;
            return (
              <li key={s.key} className={clsx('shrink-0 w-[188px] rounded-lg border px-2 py-1.5', active ? 'border-[#ff4d4f]/60 bg-[#ff4d4f]/10' : 'border-white/[0.08] bg-[#0E1118]')}>
                <div className="flex items-center gap-1">
                  <span className="text-[11px] font-medium text-neutral-100 truncate flex-1" title={s.description}>{s.name}</span>
                  <span className="text-[9px] font-mono text-neutral-500">{s.severity}</span>
                </div>
                <p className="text-[9.5px] font-mono text-neutral-500 truncate" title={s.surface === 'EVENT' ? 'Host and network telemetry' : 'Web-shop access logs'}>{s.surface === 'EVENT' ? 'events' : 'web'} · {s.mitre ?? s.category} · {s.detectable_patterns} detections</p>
                <button
                  type="button"
                  onClick={() => onLaunch(s.key, s.name, s.surface)}
                  disabled={launching === s.key}
                  className="mt-1 w-full inline-flex items-center justify-center gap-1 rounded-md bg-[#ff4d4f]/15 border border-[#ff4d4f]/40 px-2 py-0.5 text-[10.5px] font-semibold text-[#ffb3b3] hover:bg-[#ff4d4f]/25 disabled:opacity-50"
                  aria-label={`Simulate ${s.name}`}
                >
                  {launching === s.key ? <Loader2 className="w-3 h-3 animate-spin" aria-hidden /> : <Crosshair className="w-3 h-3" aria-hidden />}
                  {active ? 'Simulating…' : 'Simulate'}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {pending.length > 0 && onReview && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5" aria-label="Awaiting your approval">
          <ShieldQuestion className="w-3.5 h-3.5 text-[#fdd27a]" aria-hidden />
          <span className="text-[10.5px] text-[#fdd27a]">Awaiting your approval before they can be simulated:</span>
          {pending.map((p) => (
            <button key={p.key} type="button" onClick={() => onReview(p.key)} className="rounded-md bg-[#fbb315]/10 border border-[#fbb315]/40 px-2 py-0.5 text-[10.5px] text-[#fde7b0] hover:bg-[#fbb315]/20 max-w-[260px] truncate" aria-label={`Review ${p.name}`}>
              Review · {p.name}
            </button>
          ))}
        </div>
      )}
      {error && <p role="alert" className="mt-1 text-[10.5px] text-[#ff8f8f]">{error}</p>}
      <p className="mt-1 text-[9.5px] text-neutral-600">
        Synthetic lab telemetry only: approved emulations, sandboxed, no real traffic. Fine-tune intensity in <Link to="/logs" className="text-indigo-300/80 hover:text-indigo-200">Logs → Traffic</Link>.
      </p>
    </section>
  );
};
