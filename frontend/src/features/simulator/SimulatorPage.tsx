import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Database,
  Flame,
  Globe,
  Lock,
  Pause,
  Play,
  Radio,
  RefreshCw,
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

export const SimulatorPage: React.FC = () => {
  const { addToast } = useNotificationStore();
  const [burstCount, setBurstCount] = useState<number>(5);
  const [injectingScenario, setInjectingScenario] = useState<string | null>(null);

  const {
    data: status,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ['simulatorStatus'],
    queryFn: () => api.getSimulatorStatus(),
    refetchInterval: 5000,
  });

  const scenarios = [
    {
      id: 'BRUTE_FORCE',
      name: 'SSH Credential Stuffing',
      mitre: 'T1110.001',
      severity: 'HIGH',
      icon: Lock,
      description:
        'Simulates rapid distributed failed authentication attempts targeting root and service accounts on production bastion hosts.',
      vector: 'External IP 198.51.100.42 &rarr; 10.0.1.15:22 (SSH)',
    },
    {
      id: 'PORT_SCAN',
      name: 'Horizontal Subnet Reconnaissance',
      mitre: 'T1046',
      severity: 'MEDIUM',
      icon: Globe,
      description:
        'Probes sequential high-value service ports (21, 22, 80, 443, 3306, 3389) across internal subnets via TCP SYN packets.',
      vector: 'Host 198.51.100.104 &rarr; 10.0.2.0/24 Subnet',
    },
    {
      id: 'SQLI',
      name: 'Web Application SQL Injection',
      mitre: 'T1190',
      severity: 'CRITICAL',
      icon: Database,
      description:
        'Injects malicious SQL syntax fragments (UNION SELECT, DROP TABLE, 1=1) into public-facing customer API query parameters.',
      vector: 'Origin 203.0.113.99 &rarr; 10.0.3.50:443 (/api/v1/customers)',
    },
    {
      id: 'RANSOMWARE',
      name: 'Ransomware C2 Beaconing',
      mitre: 'T1071.001',
      severity: 'CRITICAL',
      icon: ShieldAlert,
      description:
        'Emulates high-entropy encrypted HTTPS POST heartbeats originating from an internal compromised workstation to adversary C2 domain.',
      vector: 'Endpoint 10.0.4.88 &rarr; 198.51.100.254:443 (JA3 TLS anomaly)',
    },
    {
      id: 'PRIVILEGE_ESCALATION',
      name: 'Local Privilege Escalation',
      mitre: 'T1068',
      severity: 'CRITICAL',
      icon: Terminal,
      description:
        'Emulates exploitation of Baron Samedit (CVE-2021-3156) sudo vulnerability attempting unauthorized root elevation.',
      vector: 'Local host 10.0.1.15 (/usr/bin/sudo exploit payload)',
    },
    {
      id: 'EXFILTRATION',
      name: 'DNS Tunneling Data Exfiltration',
      mitre: 'T1048',
      severity: 'HIGH',
      icon: Radio,
      description:
        'Transfers encoded multi-megabyte payloads disguised inside high-frequency DNS TXT queries to an adversary authoritative resolver.',
      vector: 'Internal node 10.0.1.20 &rarr; 8.8.8.8:53 (exfil-c2.net)',
    },
  ];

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
    try {
      await api.toggleSimulator(nextState);
      addToast({
        type: 'info',
        title: nextState ? 'Automated Generator Enabled' : 'Generator Paused',
        message: nextState
          ? 'Background simulator will now periodically inject events.'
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

          <PremiumButton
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
              Current Scenario
            </div>
            <div className="text-sm font-bold text-neutral-200 mt-0.5">
              {status?.active_scenario || 'BRUTE_FORCE'}
            </div>
          </div>
          <Flame className="w-5 h-5 text-amber-400" />
        </PremiumCard>
      </div>

      {/* Scenarios Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {scenarios.map((sc) => {
          const Icon = sc.icon;
          const isInjecting = injectingScenario === sc.id;
          return (
            <PremiumCard key={sc.id} className="flex flex-col justify-between">
              <div>
                <PremiumCardHeader>
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-white/[0.04] border border-white/[0.08] flex items-center justify-center text-indigo-400">
                      <Icon className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-xs font-semibold text-white">{sc.name}</h3>
                      <div className="text-[10px] text-neutral-400 font-mono">{sc.mitre}</div>
                    </div>
                  </div>
                  <SeverityBadge severity={sc.severity} size="sm" />
                </PremiumCardHeader>

                <PremiumCardBody>
                  <p className="text-xs text-neutral-400 leading-relaxed mb-4">{sc.description}</p>
                  <div className="p-2.5 rounded-lg bg-black/30 border border-white/[0.04] text-[11px] font-mono text-neutral-400">
                    <span className="text-neutral-500">Vector: </span>
                    <span dangerouslySetInnerHTML={{ __html: sc.vector }} />
                  </div>
                </PremiumCardBody>
              </div>

              <PremiumCardFooter>
                <span className="text-[11px] text-neutral-500 font-mono">Simulated</span>
                <PremiumButton
                  size="sm"
                  variant="primary"
                  isLoading={isInjecting}
                  leftIcon={<Flame className="w-3.5 h-3.5" />}
                  onClick={() => handleTriggerBurst(sc.id)}
                >
                  Inject Burst ({burstCount})
                </PremiumButton>
              </PremiumCardFooter>
            </PremiumCard>
          );
        })}
      </div>
    </div>
  );
};

