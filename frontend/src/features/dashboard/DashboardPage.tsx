import React, { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  Bot,
  Flame,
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

export const DashboardPage: React.FC = () => {
  const { connectionState, recentEvents } = useLiveStreamStore();

  const {
    data: metrics,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ['dashboardMetrics'],
    queryFn: () => api.getDashboardMetrics(),
    refetchInterval: 15000,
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
      {/* Top Disclaimer Banner */}
      <div className="p-3.5 rounded-xl border border-indigo-500/30 bg-indigo-950/20 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2.5 text-indigo-300">
          <Shield className="w-4 h-4 text-indigo-400 shrink-0" />
          <span>
            <strong>Simulated Cybersecurity Environment</strong>: Telemetry, indicators, and mitigation plans are safely contained within the SENTRIX sandbox.
          </span>
        </div>
        <div className="flex items-center gap-3">
          <Link
            to="/simulator"
            className="text-indigo-400 hover:text-indigo-300 font-medium inline-flex items-center gap-1 transition-colors"
          >
            <Flame className="w-3.5 h-3.5" />
            <span>Attack Studio</span>
          </Link>
          <button
            onClick={() => refetch()}
            className="text-neutral-400 hover:text-white p-1 rounded transition-colors"
            title="Refresh Metrics"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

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
            <div className="text-[11px] text-neutral-500 font-mono">Aggregated Trend</div>
          </PremiumCardHeader>
          <PremiumCardBody>
            <DetectionTrendChart />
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

