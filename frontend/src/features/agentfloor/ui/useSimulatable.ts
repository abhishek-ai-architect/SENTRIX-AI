import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/services/api/apiClient';
import type { ThreatSummary } from '@/types';

/** A threat counts as "new" for this long after SENTRIX learned it. */
export const NEW_FOR_MS = 48 * 3_600_000;

export interface SimulatableThreat {
  key: string;
  name: string;
  severity: string;
  surface: 'WEB' | 'EVENT';
  detections: number;
  /** When SENTRIX learned it (ISO), if known. */
  learnedAt?: string | null;
  /** Learned in the last 48 hours. */
  isNew: boolean;
}

/** A learned threat the red team cannot run yet, and why. */
export interface NotReadyThreat {
  key: string;
  name: string;
  isNew: boolean;
  reason: 'approval' | 'no-detection' | 'not-built';
}

const isNew = (iso: string | null | undefined, now: number) => !!iso && now - Date.parse(iso) < NEW_FOR_MS;

/** Merge the two simulators' scenario lists with the threat catalogue: new threats first, then by name. */
export function buildSimulatable(
  web: { key: string; name: string; severity: string; operational?: boolean; learned?: boolean; detectable_patterns?: number }[] | undefined,
  events: { key: string; name: string; severity: string; learned?: boolean; detectable_patterns?: number }[] | undefined,
  threats: ThreatSummary[] | undefined,
  now = Date.now(),
): { ready: SimulatableThreat[]; notReady: NotReadyThreat[] } {
  const byKey = new Map((threats ?? []).map((t) => [t.key, t]));
  const out = new Map<string, SimulatableThreat>();
  const add = (s: { key: string; name: string; severity: string; detectable_patterns?: number }, surface: 'WEB' | 'EVENT') => {
    const t = byKey.get(s.key);
    const learnedAt = t?.source === 'LEARNED' ? t.created_at : null;
    out.set(s.key, { key: s.key, name: s.name, severity: s.severity, surface, detections: s.detectable_patterns ?? 0, learnedAt, isNew: isNew(learnedAt, now) });
  };
  for (const s of web ?? []) if (!s.operational && s.learned) add(s, 'WEB');
  for (const s of events ?? []) if (s.learned && !out.has(s.key)) add(s, 'EVENT');
  const ready = [...out.values()].sort((a, b) => Number(b.isNew) - Number(a.isNew) || (b.isNew ? Date.parse(b.learnedAt!) - Date.parse(a.learnedAt!) : 0) || a.name.localeCompare(b.name));

  // learned threats the floor cannot offer yet, so it is clear why they are missing
  const notReady: NotReadyThreat[] = [];
  for (const t of threats ?? []) {
    if (t.source !== 'LEARNED' || out.has(t.key)) continue;
    const reason: NotReadyThreat['reason'] = t.pending_approval > 0 ? 'approval' : !t.detectable_patterns ? 'no-detection' : 'not-built';
    notReady.push({ key: t.key, name: t.name, isNew: isNew(t.created_at, now), reason });
  }
  notReady.sort((a, b) => Number(b.isNew) - Number(a.isNew) || a.name.localeCompare(b.name));
  return { ready, notReady };
}

/**
 * Threats the red team can run from the floor: learned attacks with an approved emulation, on the
 * web-log surface (/logs) or the event surface (event simulator). Synthetic lab telemetry only.
 */
export function useSimulatable() {
  const web = useQuery({ queryKey: ['weblogScenarios', { floor: true }], queryFn: () => api.getWebLogScenarios(), refetchInterval: 15_000 });
  const events = useQuery({ queryKey: ['simulatorScenarios', { floor: true }], queryFn: () => api.getSimulatorScenarios(), refetchInterval: 15_000 });
  // same query as the floor page (shared cache): when each threat was learned, and what still blocks it
  const catalogue = useQuery({ queryKey: ['threats', { floor: true }], queryFn: () => api.getThreats(), refetchInterval: 15_000 });
  const { ready, notReady } = useMemo(() => buildSimulatable(web.data, events.data, catalogue.data), [web.data, events.data, catalogue.data]);
  return { threats: ready, notReady, loading: web.isLoading && events.isLoading };
}
