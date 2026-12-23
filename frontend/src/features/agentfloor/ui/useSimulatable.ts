import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/services/api/apiClient';

export interface SimulatableThreat {
  key: string;
  name: string;
  severity: string;
  surface: 'WEB' | 'EVENT';
  detections: number;
}

/**
 * Threats the red team can run from the floor: learned attacks with an approved emulation, on the
 * web-log surface (/logs) or the event surface (event simulator). Synthetic lab telemetry only.
 */
export function useSimulatable() {
  const web = useQuery({ queryKey: ['weblogScenarios', { floor: true }], queryFn: () => api.getWebLogScenarios(), refetchInterval: 20_000 });
  const events = useQuery({ queryKey: ['simulatorScenarios', { floor: true }], queryFn: () => api.getSimulatorScenarios(), refetchInterval: 20_000 });
  const threats = useMemo(() => {
    const out = new Map<string, SimulatableThreat>();
    for (const s of web.data ?? []) {
      if (!s.operational && s.learned) out.set(s.key, { key: s.key, name: s.name, severity: s.severity, surface: 'WEB', detections: s.detectable_patterns ?? 0 });
    }
    for (const s of events.data ?? []) {
      if (s.learned && !out.has(s.key)) out.set(s.key, { key: s.key, name: s.name, severity: s.severity, surface: 'EVENT', detections: s.detectable_patterns ?? 0 });
    }
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [web.data, events.data]);
  return { threats, loading: web.isLoading && events.isLoading };
}
