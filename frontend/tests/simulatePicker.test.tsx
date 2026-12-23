import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { buildSimulatable, type SimulatableThreat } from '@/features/agentfloor/ui/useSimulatable';
import { PAGE_SIZE, ThreatPicker } from '@/features/agentfloor/ui/SimulateBar';
import { trainingSummary } from '@/features/agentfloor/cinema';
import type { ThreatSummary } from '@/types';

const now = Date.parse('2026-12-23T12:00:00Z');
const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();
const threat = (key: string, extra: Partial<ThreatSummary> = {}) =>
  ({ key, name: key.replace(/_/g, ' '), source: 'LEARNED', created_at: hoursAgo(24 * 10), pending_approval: 0, detectable_patterns: 2, emulations: {}, ...extra }) as ThreatSummary;

describe('simulatable threats', () => {
  it('puts newly learned threats first with a NEW flag, and says why learned ones are missing', () => {
    const web = [
      { key: 'SQL_INJECTION', name: 'SQL injection', severity: 'HIGH', learned: true, detectable_patterns: 3 },
      { key: 'NORMAL', name: 'Normal traffic', severity: 'INFO', operational: true, learned: true },
      { key: 'XSS', name: 'Cross-site scripting', severity: 'MEDIUM', learned: false },
    ];
    const events = [{ key: 'POISONED_PIPELINE', name: 'Poisoned pipeline execution', severity: 'HIGH', learned: true, detectable_patterns: 3 }];
    const threats = [
      threat('SQL_INJECTION', { source: 'SEED' }),
      threat('POISONED_PIPELINE', { created_at: hoursAgo(2) }),
      threat('CREDENTIAL_LEAKAGE', { created_at: hoursAgo(2), detectable_patterns: 0 }),
      threat('DDOS', { pending_approval: 1 }),
    ];
    const { ready, notReady } = buildSimulatable(web, events, threats, now);
    expect(ready.map((t) => [t.key, t.surface, t.isNew])).toEqual([
      ['POISONED_PIPELINE', 'EVENT', true],
      ['SQL_INJECTION', 'WEB', false],
    ]);
    expect(notReady).toEqual([
      { key: 'CREDENTIAL_LEAKAGE', name: 'CREDENTIAL LEAKAGE', isNew: true, reason: 'no-detection' },
      { key: 'DDOS', name: 'DDOS', isNew: false, reason: 'approval' },
    ]);
  });
});

describe('threat picker', () => {
  const many: SimulatableThreat[] = Array.from({ length: 20 }, (_, i) => ({
    key: `T_${i}`,
    name: `Threat ${String(i).padStart(2, '0')}`,
    severity: 'HIGH',
    surface: i % 2 ? 'EVENT' : 'WEB',
    detections: 1,
    isNew: i < 3,
  }));
  const ui = (onLaunch = vi.fn()) =>
    render(
      <MemoryRouter>
        <ThreatPicker
          threats={many}
          notReady={[
            { key: 'A', name: 'Ransomware', isNew: false, reason: 'approval' },
            { key: 'B', name: 'Credential leakage', isNew: true, reason: 'no-detection' },
          ]}
          onLaunch={onLaunch}
          launching={null}
          activeKey={null}
        />
      </MemoryRouter>,
    );

  it('pages a long list, searches it and filters newly learned threats', () => {
    const onLaunch = vi.fn();
    ui(onLaunch);
    const list = () => screen.getByRole('list', { name: 'Learned threats' });
    expect(within(list()).getAllByRole('button')).toHaveLength(PAGE_SIZE);
    expect(screen.getByText(`1–${PAGE_SIZE} of 20`)).toBeInTheDocument();
    expect(within(list()).getAllByLabelText('newly learned')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(within(list()).getAllByRole('button')).toHaveLength(20 - PAGE_SIZE);
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search threats' }), { target: { value: 'threat 07' } });
    expect(within(list()).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Simulate Threat 07']);
    expect(screen.queryByRole('navigation', { name: 'Threat pages' })).toBeNull();
    fireEvent.click(within(list()).getByRole('button', { name: 'Simulate Threat 07' }));
    expect(onLaunch).toHaveBeenCalledWith('T_7', 'Threat 07', 'EVENT');

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    fireEvent.click(screen.getByRole('button', { name: /^New/ }));
    expect(within(list()).getAllByRole('button')).toHaveLength(3);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search threats' }), { target: { value: 'nothing like this' } });
    expect(screen.getByText(/No threat matches/)).toBeInTheDocument();
  });

  it('explains learned threats that cannot be simulated yet', () => {
    ui();
    const note = screen.getByLabelText('Learned threats not ready to simulate');
    expect(note).toHaveTextContent('1 waiting for your approval before the red team can run it: Ransomware');
    expect(note).toHaveTextContent('Credential leakage NEW (no log detection learned yet, so no simulation)');
  });
});

describe('training finale', () => {
  it('sums up what the run taught SENTRIX', () => {
    const beats = [
      { kind: 'discover_done' as const, data: { newThreats: ['A', 'B', 'C'] } },
      { kind: 'detect_done' as const, data: { detections: [{ key: 'A', count: 2 }, { key: 'B', count: 3 }] } },
      { kind: 'approval' as const, data: { decision: 'approved' } },
      { kind: 'approval' as const, data: { decision: 'approved' } },
      { kind: 'approval' as const, data: { decision: 'rejected' } },
      { kind: 'published' as const, data: {} },
    ];
    expect(trainingSummary(beats)).toEqual({
      caption: 'Training completed successfully',
      detail: '3 new threats learned · 5 detections live · 2 emulations approved, ready in Simulate attacks · 1 rejected',
    });
  });
});
