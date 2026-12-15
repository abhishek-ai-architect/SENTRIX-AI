import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Database,
  Flame,
  Globe,
  GraduationCap,
  Lock,
  Pause,
  Play,
  Radio,
  ShieldAlert,
  Terminal,
  Zap,
} from 'lucide-react';
import {
  PremiumCard,
  PremiumCardBody,
  PremiumCardFooter,
  PremiumCardHeader,
} from '@/components/ui/PremiumCard';
import { PremiumButton } from '@/components/ui/PremiumButton';
import { SeverityBadge } from '@/components/ui/SeverityBadge';
import { api } from '@/services/api/apiClient';
import { useNotificationStore } from '@/stores/notificationStore';

// Scenarios are learned threats (approved EVENT emulations), so icons follow the ATT&CK tactic.
const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  CREDENTIAL_ACCESS: Lock,
  DISCOVERY: Globe,
  RECONNAISSANCE: Globe,
  INITIAL_ACCESS: Database,
  COMMAND_AND_CONTROL: ShieldAlert,
  PRIVILEGE_ESCALATION: Terminal,
  EXFILTRATION: Radio,
};

export const SimulatorPage: React.FC = () => {
  const { addToast } = useNotificationStore();
  const [burstCount, setBurstCount] = useState<number>(5);
  const [injectingScenario, setInjectingScenario] = useState<string | null>(null);
  const [feederChoice, setFeederChoice] = useState<string | null>(null);

  const {
    data: status,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ['simulatorStatus'],
    queryFn: () => api.getSimulatorStatus(),
    refetchInterval: 5000,
  });

  // Only attacks SENTRIX has learned can be simulated; re-checked so newly trained (or deleted)
  // knowledge shows up without a reload.
  const { data: allScenarios = [], isLoading: scenariosLoading } = useQuery({
    queryKey: ['simulatorScenarios'],
    queryFn: () => api.getSimulatorScenarios(),
    refetchInterval: 15000,
  });
  const scenarios = allScenarios.filter((sc) => sc.learned);
  const locked = allScenarios.filter((sc) => !sc.learned);
  const activeLearned = scenarios.find((sc) => sc.key === status?.active_scenario);
  const feederScenario = feederChoice ?? activeLearned?.key ?? scenarios[0]?.key ?? null;
  const scenarioName = (key?: string | null) => allScenarios.find((sc) => sc.key === key)?.name ?? key ?? '—';

  const handleTriggerBurst = async (scenarioId: string) => {
    setInjectingScenario(scenarioId);
    try {
      const res: any = await api.triggerSimulatorBurst(scenarioId, burstCount);
      addToast({
        type: 'success',
        title: 'Attack Telemetry Injected',
        message: `Injected ${burstCount} simulated events. Generated/updated: ${res.incidents_affected?.join(', ') || 'Correlated incident'}.`,
      });
      refetch();
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Simulation Failed',
        message: err.message || 'Could not inject simulation events.',
      });
    } finally {
      setInjectingScenario(null);
    }
  };

  const handleToggleAutomated = async () => {
    const nextState = !status?.is_running;
    if (nextState && !feederScenario) return;
    try {
      await api.toggleSimulator(nextState, nextState ? feederScenario ?? undefined : undefined);
      addToast({
        type: 'info',
        title: nextState ? 'Automated Generator Enabled' : 'Generator Paused',
        message: nextState
          ? `Injecting ${scenarioName(feederScenario)} events every 15 seconds.`
          : 'Automated background generator has been suspended.',
      });
      refetch();
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Toggle Failed',
        message: err.message || 'Failed to toggle simulator status.',
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Studio Header Card */}
      <div className="p-6 rounded-2xl bg-gradient-to-r from-[#151926] to-[#12151E] border border-white/[0.08] flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Flame className="w-5 h-5 text-indigo-400" />
            <h2 className="text-lg font-bold text-white">Attack Simulation Studio</h2>
          </div>
          <p className="text-xs text-neutral-400 max-w-xl">
            Safely test detection rules, LangGraph multi-agent investigations, and automated response plans by injecting controlled adversarial scenarios.
            Only attacks SENTRIX has learned from trained knowledge are offered, so every injected scenario can be detected.
          </p>
        </div>

        {/* Controls */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 bg-[#0E1118] border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs text-neutral-300">
            <span>Burst Size:</span>
            <select
              value={burstCount}
              onChange={(e) => setBurstCount(Number(e.target.value))}
              className="bg-transparent text-indigo-400 font-semibold focus:outline-none cursor-pointer"
            >
              <option value={1}>1 Event</option>
              <option value={5}>5 Events</option>
              <option value={15}>15 Events</option>
              <option value={30}>30 Events</option>
            </select>
          </div>

          <div className="flex items-center gap-2 bg-[#0E1118] border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs text-neutral-300">
            <span>Feeder:</span>
            <select
              aria-label="Auto feeder scenario"
              value={feederScenario ?? ''}
              disabled={!scenarios.length || !!status?.is_running}
              onChange={(e) => setFeederChoice(e.target.value)}
              className="bg-transparent text-indigo-400 font-semibold focus:outline-none cursor-pointer disabled:opacity-50 max-w-[220px]"
            >
              {!scenarios.length && <option value="">No learned attacks</option>}
              {scenarios.map((sc) => (
                <option key={sc.key} value={sc.key}>
                  {sc.name}
                </option>
              ))}
            </select>
          </div>

          <PremiumButton
            disabled={!status?.is_running && !feederScenario}
            variant={status?.is_running ? 'danger' : 'secondary'}
            leftIcon={status?.is_running ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            onClick={handleToggleAutomated}
          >
            {status?.is_running ? 'Pause Auto Feeder' : 'Start Auto Feeder'}
          </PremiumButton>
        </div>
      </div>

      {/* Simulator Status Overview */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <PremiumCard className="p-4 flex items-center justify-between">
          <div>
            <div className="text-[11px] text-neutral-400 uppercase tracking-wider font-semibold">
              Feeder Status
            </div>
            <div className="text-sm font-bold text-white mt-0.5">
              {status?.is_running ? (
                <span className="text-emerald-400 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                  Running Active Feed
                </span>
              ) : (
                <span className="text-neutral-400">Idle / Manual Only</span>
              )}
            </div>
          </div>
          <Zap className={`w-5 h-5 ${status?.is_running ? 'text-emerald-400' : 'text-neutral-600'}`} />
        </PremiumCard>

        <PremiumCard className="p-4 flex items-center justify-between">
          <div>
            <div className="text-[11px] text-neutral-400 uppercase tracking-wider font-semibold">
              Total Injected Events
            </div>
            <div className="text-sm font-bold font-mono text-white mt-0.5">
              {(status?.total_events_generated || 0).toLocaleString()}
            </div>
          </div>
          <Database className="w-5 h-5 text-indigo-400" />
        </PremiumCard>

        <PremiumCard className="p-4 flex items-center justify-between">
          <div>
            <div className="text-[11px] text-neutral-400 uppercase tracking-wider font-semibold">
              {status?.is_running ? 'Feeding Scenario' : 'Available Scenarios'}
            </div>
            <div className="text-sm font-bold text-neutral-200 mt-0.5">
              {status?.is_running ? scenarioName(status?.active_scenario) : `${scenarios.length} learned attack${scenarios.length === 1 ? '' : 's'}`}
            </div>
          </div>
          <Flame className="w-5 h-5 text-amber-400" />
        </PremiumCard>
      </div>

      {/* Learned scenarios */}
      {scenariosLoading ? (
        <div className="text-xs text-neutral-500">Checking what SENTRIX has learned…</div>
      ) : scenarios.length === 0 ? (
        <PremiumCard className="p-8 text-center" data-testid="no-learned-scenarios">
          <GraduationCap className="w-6 h-6 mx-auto text-neutral-500 mb-2" />
          <h3 className="text-sm font-semibold text-white">No attacks learned yet</h3>
          <p className="text-xs text-neutral-400 mt-1 max-w-md mx-auto">
            Train a threat document (for example a MITRE ATT&amp;CK technique or a playbook) and SENTRIX learns its
            patterns. Its attack then appears here, ready to simulate.
          </p>
          <Link to="/knowledge" className="inline-block mt-3 text-xs text-indigo-300 hover:text-indigo-200">
            Go to Knowledge →
          </Link>
        </PremiumCard>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {scenarios.map((sc) => {
            const Icon = ICONS[sc.category] ?? ShieldAlert;
            const isInjecting = injectingScenario === sc.key;
            return (
              <PremiumCard key={sc.key} className="flex flex-col justify-between">
                <div>
                  <PremiumCardHeader>
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-lg bg-white/[0.04] border border-white/[0.08] flex items-center justify-center text-indigo-400">
                        <Icon className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-xs font-semibold text-white">{sc.name}</h3>
                        <div className="text-[10px] text-neutral-400 font-mono">
                          {sc.category} · {sc.mitre}
                        </div>
                      </div>
                    </div>
                    <SeverityBadge severity={sc.severity} size="sm" />
                  </PremiumCardHeader>

                  <PremiumCardBody>
                    <p className="text-xs text-neutral-400 leading-relaxed mb-4">{sc.description}</p>
                    {sc.vector && (
                      <div className="p-2.5 rounded-lg bg-black/30 border border-white/[0.04] text-[11px] font-mono text-neutral-400 break-words">
                        <span className="text-neutral-500">How attackers do it: </span>
                        {sc.vector}
                      </div>
                    )}
                    {sc.emulation_version != null && (
                      <Link
                        to={`/knowledge/detections?tab=threats&threat=${encodeURIComponent(sc.key)}`}
                        className="mt-2 inline-flex items-center gap-1 text-[11px] text-indigo-300 hover:text-indigo-200"
                      >
                        Approved emulation v{sc.emulation_version}
                        {sc.source === 'LEARNED' ? ' (AI-written)' : ''} · view code →
                      </Link>
                    )}
                    <div className="mt-3 text-[11px] text-neutral-400">
                      <div className="flex items-center gap-1.5 text-emerald-300/80">
                        <GraduationCap className="w-3.5 h-3.5" />
                        <span>
                          Learned · {sc.known_patterns} pattern{sc.known_patterns === 1 ? '' : 's'}
                          {sc.detectable_patterns ? ` (${sc.detectable_patterns} auto-matched)` : ' (watch guidance)'}
                        </span>
                      </div>
                      {sc.documents.length > 0 && (
                        <ul className="mt-1 space-y-0.5 text-[10px] text-neutral-500">
                          {sc.documents.slice(0, 3).map((d) => (
                            <li key={d} className="truncate" title={d}>
                              from {d}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </PremiumCardBody>
                </div>

                <PremiumCardFooter>
                  <span className="text-[11px] text-neutral-500 font-mono">{sc.event_type}</span>
                  <PremiumButton
                    size="sm"
                    variant="primary"
                    isLoading={isInjecting}
                    leftIcon={<Flame className="w-3.5 h-3.5" />}
                    onClick={() => handleTriggerBurst(sc.key)}
                  >
                    Inject Burst ({burstCount})
                  </PremiumButton>
                </PremiumCardFooter>
              </PremiumCard>
            );
          })}
        </div>
      )}

      {locked.length > 0 && (
        <p className="text-[11px] text-neutral-500">
          {locked.length} more attack{locked.length === 1 ? '' : 's'} will appear here once SENTRIX learns{' '}
          {locked.length === 1 ? 'it' : 'them'} from trained knowledge.{' '}
          <Link to="/knowledge" className="text-indigo-300 hover:text-indigo-200">
            Train knowledge →
          </Link>
        </p>
      )}
    </div>
  );
};

