import React, { useEffect, useState } from 'react';
import { clsx } from 'clsx';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  Bot,
  Flame,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Shield,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { AttackCategoryChart } from '@/components/charts/AttackCategoryChart';
import { DetectionTrendChart } from '@/components/charts/DetectionTrendChart';
import { SeverityDistributionChart } from '@/components/charts/SeverityDistributionChart';
import { LiveIndicator } from '@/components/ui/LiveIndicator';
import {
  PremiumCard,
  PremiumCardBody,
  PremiumCardHeader,
} from '@/components/ui/PremiumCard';
import { SeverityBadge } from '@/components/ui/SeverityBadge';
import { SkeletonLoader } from '@/components/ui/SkeletonLoader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { api } from '@/services/api/apiClient';
import { wsManager } from '@/services/websocket/websocketManager';
import { useLiveStreamStore } from '@/stores/liveStreamStore';

const REFRESH_MS = 5000;
const AUTO_KEY = 'sentrix_dashboard_auto_refresh';

/** "just now", "12 s ago", "3 min ago" */
export function agoLabel(updatedAt: number, now: number): string {
  if (!updatedAt) return 'not loaded yet';
  const s = Math.max(0, Math.floor((now - updatedAt) / 1000));
  if (s < 2) return 'just now';
  if (s < 60) return `${s} s ago`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ago`;
}

export const DashboardPage: React.FC = () => {
  const { connectionState, recentEvents } = useLiveStreamStore();
  const [auto, setAuto] = useState(() => localStorage.getItem(AUTO_KEY) !== 'off');
  const [now, setNow] = useState(() => Date.now());

  const {
    data: metrics,
    isLoading,
    isFetching,
    isError,
    dataUpdatedAt,
    refetch,
  } = useQuery({
    queryKey: ['dashboardMetrics'],
    queryFn: () => api.getDashboardMetrics(),
    refetchInterval: auto ? REFRESH_MS : false,
    refetchIntervalInBackground: false,
  });

  // tick the "updated … ago" label every second
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const toggleAuto = () =>
    setAuto((on) => {
      localStorage.setItem(AUTO_KEY, on ? 'off' : 'on');
      return !on;
    });

  // When WebSocket notifies incident or event updates, refresh metrics
  useEffect(() => {
    const unsubIncident = wsManager.subscribe('INCIDENT_CREATED', () => refetch());
    const unsubStatus = wsManager.subscribe('INCIDENT_STATUS_CHANGED', () => refetch());
    const unsubPlan = wsManager.subscribe('RESPONSE_PLAN_REVIEWED', () => refetch());

    return () => {
      unsubIncident();
      unsubStatus();
      unsubPlan();
    };
  }, [refetch]);

  return (
    <div className="space-y-6">
      {/* Page header: what this is, how fresh the data is, and the controls */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">SOC Overview</h1>
          <p className="mt-1 flex items-center gap-1.5 text-[13px] text-neutral-400">
            <Shield className="w-3.5 h-3.5 text-indigo-400 shrink-0" aria-hidden />
            Simulated lab: all telemetry and response plans stay inside the SENTRIX sandbox.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            role="status"
            aria-live="off"
            className={clsx(
              'inline-flex items-center gap-2 h-9 rounded-xl border px-3 text-[12px]',
              isError ? 'border-red-500/30 text-red-300' : 'border-white/[0.08] text-neutral-400',
            )}
          >
            <span className="relative flex w-2 h-2" aria-hidden>
              {auto && !isError && <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60 animate-ping" />}
              <span className={clsx('relative inline-flex w-2 h-2 rounded-full', isError ? 'bg-red-500' : auto ? 'bg-emerald-500' : 'bg-neutral-500')} />
            </span>
            {isError ? 'Update failed' : auto ? 'Live' : 'Paused'}
            <span className="text-neutral-500">·</span>
            <span className="tabular-nums">Updated {agoLabel(dataUpdatedAt, now)}</span>
          </span>
          <button
            type="button"
            onClick={toggleAuto}
            aria-pressed={auto}
            title={auto ? `Refreshing every ${REFRESH_MS / 1000} s` : 'Auto-refresh is off'}
            className={clsx(
              'inline-flex items-center gap-1.5 h-9 rounded-xl border px-3 text-[12px] font-medium transition-colors',
              auto ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-white/[0.08] text-neutral-300 hover:bg-white/[0.04]',
            )}
          >
            {auto ? <Pause className="w-3.5 h-3.5" aria-hidden /> : <Play className="w-3.5 h-3.5" aria-hidden />}
            {auto ? `Auto-refresh ${REFRESH_MS / 1000} s` : 'Auto-refresh off'}
          </button>
          <button
            type="button"
            onClick={() => void refetch()}
            disabled={isFetching}
            aria-label="Refresh now"
            title="Refresh now"
            className="inline-flex items-center justify-center w-9 h-9 rounded-xl border border-white/[0.08] text-neutral-300 hover:bg-white/[0.04] hover:text-white disabled:cursor-wait transition-colors"
          >
            <RefreshCw className={clsx('w-4 h-4', isFetching && 'animate-spin')} aria-hidden />
          </button>
          <Link
            to="/simulator"
            className="inline-flex items-center gap-1.5 h-9 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-3.5 text-[12px] font-semibold text-on-accent transition-colors"
          >
            <Flame className="w-3.5 h-3.5" aria-hidden />
            Attack Studio
          </Link>
        </div>
      </header>

      {/* Primary KPI Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Total Events */}
        <PremiumCard className="p-5">
          <div className="flex items-center justify-between text-neutral-400 mb-2">
            <span className="text-xs font-semibold tracking-wider uppercase text-neutral-400">
              Security Events
            </span>
            <Radio className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="text-2xl font-bold font-mono tracking-tight text-white">
            {isLoading ? (
              <SkeletonLoader className="h-8 w-20" />
            ) : (
              (metrics?.total_events || 0).toLocaleString()
            )}
          </div>
          <div className="text-[11px] text-neutral-400 mt-1 flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            <span>Streaming ingestion active</span>
          </div>
        </PremiumCard>

        {/* Active Incidents */}
        <PremiumCard className="p-5">
          <div className="flex items-center justify-between text-neutral-400 mb-2">
            <span className="text-xs font-semibold tracking-wider uppercase text-neutral-400">
              Active Incidents
            </span>
            <AlertOctagon className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-bold font-mono tracking-tight text-white">
            {isLoading ? (
              <SkeletonLoader className="h-8 w-16" />
            ) : (
              metrics?.active_incidents || 0
            )}
          </div>
          <div className="text-[11px] text-neutral-400 mt-1">
            Requiring triage or investigation
          </div>
        </PremiumCard>

        {/* Critical Threats */}
        <PremiumCard className="p-5">
          <div className="flex items-center justify-between text-neutral-400 mb-2">
            <span className="text-xs font-semibold tracking-wider uppercase text-neutral-400">
              Critical Severity
            </span>
            <ShieldAlert className="w-4 h-4 text-red-400" />
          </div>
          <div className="text-2xl font-bold font-mono tracking-tight text-red-400">
            {isLoading ? (
              <SkeletonLoader className="h-8 w-14" />
            ) : (
              metrics?.critical_incidents || 0
            )}
          </div>
          <div className="text-[11px] text-neutral-400 mt-1">
            Immediate analyst response required
          </div>
        </PremiumCard>

        {/* High Severity */}
        <PremiumCard className="p-5">
          <div className="flex items-center justify-between text-neutral-400 mb-2">
            <span className="text-xs font-semibold tracking-wider uppercase text-neutral-400">
              High Severity
            </span>
            <AlertTriangle className="w-4 h-4 text-orange-400" />
          </div>
          <div className="text-2xl font-bold font-mono tracking-tight text-orange-400">
            {isLoading ? (
              <SkeletonLoader className="h-8 w-14" />
            ) : (
              metrics?.high_severity_incidents || 0
            )}
          </div>
          <div className="text-[11px] text-neutral-400 mt-1">
            Multi-source correlated alerts
          </div>
        </PremiumCard>
      </div>

      {/* Visual Analytics Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Detection Trend (Area Chart) */}
        <PremiumCard className="lg:col-span-2">
          <PremiumCardHeader>
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-indigo-400" />
              <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">
                Detection Activity Timeline (24 Hours)
              </h3>
            </div>
            <div className="text-[11px] text-neutral-500">Events per hour</div>
          </PremiumCardHeader>
          <PremiumCardBody>
            <DetectionTrendChart timeline={metrics?.event_timeline} />
          </PremiumCardBody>
        </PremiumCard>

        {/* Severity Distribution (Donut Chart) */}
        <PremiumCard>
          <PremiumCardHeader>
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-400" />
              <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">
                Incident Severity Distribution
              </h3>
            </div>
          </PremiumCardHeader>
          <PremiumCardBody>
            <SeverityDistributionChart distribution={metrics?.severity_distribution} />
          </PremiumCardBody>
        </PremiumCard>
      </div>

      {/* Bottom Row: Attack Categories & Live Telemetry Stream */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Attack Vectors */}
        <PremiumCard>
          <PremiumCardHeader>
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-cyan-400" />
              <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">
                MITRE Attack Categories
              </h3>
            </div>
          </PremiumCardHeader>
          <PremiumCardBody>
            <AttackCategoryChart categories={metrics?.attack_category_distribution} />
          </PremiumCardBody>
        </PremiumCard>

        {/* Live Security Event Ticker */}
        <PremiumCard className="lg:col-span-2">
          <PremiumCardHeader>
            <div className="flex items-center gap-3">
              <Radio className="w-4 h-4 text-indigo-400" />
              <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">
                Live Ingested Telemetry Feed
              </h3>
              <LiveIndicator state={connectionState} showText={false} />
            </div>
            <Link
              to="/events"
              className="text-xs text-indigo-400 hover:text-indigo-300 font-medium inline-flex items-center gap-1 transition-colors"
            >
              <span>View Full Stream</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </PremiumCardHeader>
          <div className="divide-y divide-white/[0.04] max-h-[260px] overflow-y-auto">
            {recentEvents.length > 0 ? (
              recentEvents.slice(0, 5).map((ev) => (
                <div key={ev.id} className="p-3.5 hover:bg-white/[0.02] flex items-center justify-between text-xs transition-colors">
                  <div className="flex items-center gap-3 min-w-0">
                    <SeverityBadge severity={ev.severity} size="sm" />
                    <div className="truncate">
                      <span className="font-semibold text-neutral-200">{ev.signature_name}</span>
                      <span className="text-neutral-500 font-mono ml-2">
                        {ev.source_ip} &rarr; {ev.destination_ip}:{ev.port || 'N/A'}
                      </span>
                    </div>
                  </div>
                  <div className="text-[11px] text-neutral-500 font-mono shrink-0 ml-4">
                    {new Date(ev.timestamp).toLocaleTimeString()}
                  </div>
                </div>
              ))
            ) : metrics?.recent_activity_timeline?.length ? (
              metrics.recent_activity_timeline.map((act) => (
                <div key={act.id} className="p-3.5 hover:bg-white/[0.02] flex items-center justify-between text-xs transition-colors">
                  <div className="flex items-center gap-3 min-w-0">
                    <SeverityBadge severity={act.severity} size="sm" />
                    <div className="truncate">
                      <span className="font-semibold text-neutral-200">{act.title}</span>
                      <span className="text-neutral-500 font-mono ml-2">[{act.attack_category}]</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <StatusBadge status={act.status} size="sm" />
                    <Link
                      to={`/incidents/${act.id}`}
                      className="text-indigo-400 hover:text-indigo-300"
                    >
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </div>
              ))
            ) : (
              <div className="p-8 text-center text-xs text-neutral-500">
                Awaiting telemetry stream. Trigger an attack simulation to view live events.
              </div>
            )}
          </div>
        </PremiumCard>
      </div>
    </div>
  );
};

