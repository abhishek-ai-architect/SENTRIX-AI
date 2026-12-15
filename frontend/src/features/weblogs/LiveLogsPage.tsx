import React, { useCallback, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { Building2, Loader2, Play, ScrollText, Square, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { clsx } from 'clsx';
import { api } from '@/services/api/apiClient';
import { useNotificationStore } from '@/stores/notificationStore';
import type { WebLogRecord } from '@/types';
import { DetectionCoverage } from './DetectionCoverage';
import { LogConsole } from './LogConsole';
import { LogDetail } from './LogDetail';
import { STATUS_CLASS_META, STATUS_COLORS } from './logEncoding';
import { TrafficChart } from './TrafficChart';
import { TrafficControls } from './TrafficControls';
import { StreamState, useWebLogStream } from './useWebLogStream';
import { WatchAgentsPrompt } from './WatchAgentsPrompt';

const STREAM_PILL: Record<StreamState, { label: string; className: string; dot: string }> = {
  live: { label: 'Live', className: 'text-emerald-300 border-emerald-400/40 bg-emerald-500/10', dot: 'bg-emerald-400 animate-pulse' },
  connecting: { label: 'Connecting', className: 'text-neutral-300 border-white/15 bg-white/[0.04]', dot: 'bg-neutral-400' },
  reconnecting: { label: 'Reconnecting', className: 'text-amber-200 border-amber-300/40 bg-amber-400/10', dot: 'bg-amber-300 animate-pulse' },
  error: { label: 'Stream offline', className: 'text-red-300 border-red-400/40 bg-red-500/10', dot: 'bg-red-400' },
};

const Kpi: React.FC<{ label: string; value: React.ReactNode; color?: string; hint?: string }> = ({ label, value, color, hint }) => (
  <div className="rounded-lg bg-[#12151E] border border-white/[0.06] px-3 py-2 min-w-0" title={hint}>
    <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-neutral-500 font-mono truncate">
      {color && <span className="w-2 h-2 rounded-sm shrink-0" style={{ background: color }} aria-hidden="true" />}
      {label}
    </div>
    <div className="mt-0.5 text-lg font-semibold text-white tabular-nums">{value}</div>
  </div>
);

export const LiveLogsPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { addToast } = useNotificationStore();
  const [paused, setPaused] = useState(false);
  const [selected, setSelected] = useState<WebLogRecord | null>(null);
  const [bursting, setBursting] = useState<string | null>(null);
  const { records, status, setStatus, state, error, pending } = useWebLogStream(paused);

  // Re-checked regularly: training or deleting knowledge changes which attacks can be simulated.
  const { data: scenarios = [] } = useQuery({
    queryKey: ['weblogScenarios'],
    queryFn: () => api.getWebLogScenarios(),
    refetchInterval: 15000,
  });
  const { data: stats } = useQuery({
    queryKey: ['weblogStats'],
    queryFn: () => api.getWebLogStats(),
    refetchInterval: 2000,
  });

  const control = useMutation({
    mutationFn: (body: Parameters<typeof api.controlWebLogs>[0]) => api.controlWebLogs(body),
    onSuccess: (s) => setStatus(s),
    onError: (e: Error) => addToast({ type: 'error', title: 'Could not update the generator', message: e.message }),
  });

  const running = !!status?.running;
  const onBurst = useCallback(
    async (key: string) => {
      setBursting(key);
      try {
        const res = await api.burstWebLogs(key, 20);
        addToast({
          type: 'success',
          title: `Injected ${res.records} records`,
          message: res.escalated ? `${res.escalated} escalated to security events` : 'Correlated with earlier escalations',
        });
        queryClient.invalidateQueries({ queryKey: ['weblogStats'] });
      } catch (e) {
        addToast({ type: 'error', title: 'Burst failed', message: (e as Error).message });
      } finally {
        setBursting(null);
      }
    },
    [addToast, queryClient]
  );

  const clear = async () => {
    await api.clearWebLogs();
    setSelected(null);
    queryClient.invalidateQueries({ queryKey: ['weblogStats'] });
  };

  const pill = STREAM_PILL[state];
  const sc = stats?.status_classes;

  return (
    <div className="flex flex-col gap-3">
      <WatchAgentsPrompt />
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ScrollText className="w-5 h-5 text-indigo-400" />
            <h2 className="text-lg font-bold text-white">Live Log Console</h2>
            <span className={clsx('flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-semibold uppercase tracking-wider', pill.className)} title={error ?? undefined}>
              <span className={clsx('w-1.5 h-1.5 rounded-full', pill.dot)} />
              {pill.label}
            </span>
          </div>
          <p className="text-xs text-neutral-400 mt-0.5">
            Synthetic access logs from <span className="font-mono text-neutral-300">{status?.host ?? 'shop.sentrix.lab'}</span>. Suspicious patterns are
            classified and escalated into Security Events.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/knowledge/agents"
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs text-[#ffc9c9] hover:text-white bg-[#ff4d4f]/10 border border-[#ff4d4f]/30 hover:border-[#ff4d4f]/60"
          >
            <Building2 className="w-3.5 h-3.5" /> Watch the agents (3D)
          </Link>
          <button
            type="button"
            onClick={clear}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs text-neutral-300 hover:text-white bg-[#12151E] border border-white/[0.06]"
          >
            <Trash2 className="w-3.5 h-3.5" /> Clear logs
          </button>
          <button
            type="button"
            onClick={() => control.mutate({ running: !running })}
            disabled={control.isPending || !status}
            className={clsx(
              'flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50',
              running ? 'bg-red-500/15 text-red-200 border border-red-400/40 hover:bg-red-500/25' : 'bg-indigo-600 text-white hover:bg-indigo-500'
            )}
          >
            {control.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : running ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3.5 h-3.5" />}
            {running ? 'Stop traffic' : 'Start traffic'}
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-3 md:grid-cols-5 xl:grid-cols-9 gap-2" aria-label="Last 60 seconds">
        <Kpi label="Req / s" value={stats?.rps ?? 0} hint="Average over the last 10 seconds" />
        <Kpi label="2xx" value={sc?.['2xx'] ?? 0} color={STATUS_CLASS_META['2xx'].color} hint="Last 60 s" />
        <Kpi label="3xx" value={sc?.['3xx'] ?? 0} color={STATUS_CLASS_META['3xx'].color} hint="Last 60 s" />
        <Kpi label="4xx" value={sc?.['4xx'] ?? 0} color={STATUS_CLASS_META['4xx'].color} hint="Last 60 s" />
        <Kpi label="5xx" value={sc?.['5xx'] ?? 0} color={STATUS_CLASS_META['5xx'].color} hint="Last 60 s" />
        <Kpi label="Warnings" value={stats?.levels.WARN ?? 0} color={STATUS_COLORS.warning} hint="WARN lines, last 60 s" />
        <Kpi label="Critical" value={stats?.levels.CRITICAL ?? 0} color={STATUS_COLORS.critical} hint="CRITICAL lines, last 60 s" />
        <Kpi label="p95 latency" value={stats ? `${stats.p95_latency_ms >= 1000 ? `${(stats.p95_latency_ms / 1000).toFixed(1)}s` : `${Math.round(stats.p95_latency_ms)}ms`}` : '—'} />
        <Kpi label="Escalated" value={stats?.escalated_events ?? status?.escalated_events ?? 0} hint="Security events raised by learned detections since the backend started" />
      </div>

      <DetectionCoverage coverage={stats?.detection} scenarios={scenarios} />

      {/* Chart + top talkers */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] gap-3">
        <section className="rounded-xl bg-[#12151E] border border-white/[0.06] p-3" aria-label="Traffic by status">
          <div className="flex items-baseline justify-between mb-1">
            <h3 className="text-xs font-semibold text-neutral-200">Requests per second by status</h3>
            <span className="text-[10px] text-neutral-500">last 60 s</span>
          </div>
          <TrafficChart series={stats?.series ?? []} />
        </section>
        <section className="rounded-xl bg-[#12151E] border border-white/[0.06] p-3 min-w-0" aria-label="Top clients">
          <h3 className="text-xs font-semibold text-neutral-200 mb-2">Top clients</h3>
          <ul className="space-y-1">
            {(stats?.top_clients ?? []).map((c) => (
              <li key={c.client_ip} className="flex items-center gap-2 text-xs">
                <span className={clsx('font-mono truncate', c.flagged ? 'text-amber-200' : 'text-neutral-300')}>{c.client_ip}</span>
                {c.flagged && <span className="px-1 rounded text-[9px] font-semibold bg-[#dc3c3d]/20 text-[#ff9b9b] border border-[#dc3c3d]/40">FLAGGED</span>}
                <span className="ml-auto font-mono text-neutral-400 tabular-nums">{c.count}</span>
              </li>
            ))}
            {!stats?.top_clients.length && <li className="text-[11px] text-neutral-500">No traffic in the last minute.</li>}
          </ul>
        </section>
        <section className="rounded-xl bg-[#12151E] border border-white/[0.06] p-3 min-w-0" aria-label="Top paths">
          <h3 className="text-xs font-semibold text-neutral-200 mb-2">Top paths</h3>
          <ul className="space-y-1">
            {(stats?.top_paths ?? []).map((p) => {
              const max = stats?.top_paths[0]?.count || 1;
              return (
                <li key={p.path} className="relative text-xs">
                  <span className="absolute inset-y-0 left-0 rounded bg-indigo-500/10" style={{ width: `${(p.count / max) * 100}%` }} aria-hidden="true" />
                  <span className="relative flex items-center gap-2 px-1.5 py-0.5">
                    <span className="font-mono truncate text-neutral-200">{p.path}</span>
                    <span className="ml-auto font-mono text-neutral-400 tabular-nums">{p.count}</span>
                  </span>
                </li>
              );
            })}
            {!stats?.top_paths.length && <li className="text-[11px] text-neutral-500">No traffic in the last minute.</li>}
          </ul>
        </section>
      </div>

      {/* Console + side panel */}
      {/* The page scrolls; the console always gets (almost) a full screen of its own. */}
      <div className="flex gap-3 h-[calc(100vh-8rem)] min-h-[480px]" data-testid="console-area">
        <section className="flex-1 min-w-0 rounded-xl bg-[#0B0D12] border border-white/[0.06] overflow-hidden">
          <LogConsole
            records={records}
            paused={paused}
            pending={pending}
            onTogglePause={() => setPaused((p) => !p)}
            selectedId={selected?.id ?? null}
            onSelect={setSelected}
          />
        </section>
        <aside className="w-[340px] shrink-0 rounded-xl bg-[#12151E] border border-white/[0.06] overflow-hidden hidden lg:block">
          <AnimatePresence mode="wait" initial={false}>
            {selected ? (
              <motion.div key={selected.id} className="h-full" initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 12 }}>
                <LogDetail record={selected} onClose={() => setSelected(null)} />
              </motion.div>
            ) : (
              <motion.div key="controls" className="h-full overflow-y-auto p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-semibold text-white">Traffic simulator</h3>
                  <span className={clsx('text-[10px] font-mono', running ? 'text-emerald-300' : 'text-neutral-500')}>{running ? 'RUNNING' : 'STOPPED'}</span>
                </div>
                <TrafficControls
                  status={status}
                  scenarios={scenarios}
                  bursting={bursting}
                  onRate={(rate) => control.mutate({ rate_per_second: rate })}
                  onScenario={(key, intensity) => control.mutate({ scenarios: { [key]: intensity } })}
                  onBurst={onBurst}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </aside>
      </div>
    </div>
  );
};
