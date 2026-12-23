import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import React, { useState } from 'react';
import { SimulateBar } from '@/features/agentfloor/ui/SimulateBar';
import { DetectedPanel, emailStatus } from '@/features/agentfloor/ui/DetectedPanel';
import { placeOf } from '@/features/agentfloor/ui/AttackDetailsModal';
import { api } from '@/services/api/apiClient';
import type { CampaignStatus, Incident, NotificationActivity, WebLogStatus } from '@/types';

const wrap = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );

const baseStatus: WebLogStatus = {
  running: false, rate_per_second: 6, scenarios: {}, host: 'shop.sentrix.lab', buffered: 0, started_at: null,
  total_records: 0, escalated_events: 0, subscribers: 1,
};
const campaign = (over: Partial<CampaignStatus> = {}): CampaignStatus => ({
  running: true, started_at: new Date().toISOString(), launched: 3, min_gap_seconds: 10, max_gap_seconds: 25, attacks: 2,
  last: { key: 'SQL_INJECTION', name: 'SQL injection', records: 24, source_ips: ['203.0.113.34', '198.51.100.7', '192.0.2.9'], at: new Date().toISOString() },
  next_at: new Date(Date.now() + 12_000).toISOString(),
  ...over,
});

const Harness: React.FC = () => {
  const [status, setStatus] = useState<WebLogStatus | null>(baseStatus);
  return <SimulateBar onLaunch={() => undefined} launching={null} activeKey={null} status={status} onStatus={setStatus} />;
};

describe('live attack mode', () => {
  afterEach(() => vi.restoreAllMocks());

  it('explains itself, starts random learned attacks and shows what it launched', async () => {
    vi.spyOn(api, 'getWebLogScenarios').mockResolvedValue([
      { key: 'SQL_INJECTION', name: 'SQL injection', description: '', category: 'INITIAL_ACCESS', mitre: 'T1190', severity: 'CRITICAL', max_rate: 5, learned: true, detectable_patterns: 4 },
    ] as never);
    vi.spyOn(api, 'getSimulatorScenarios').mockResolvedValue([] as never);
    const start = vi.spyOn(api, 'setLiveAttacks').mockResolvedValue(campaign());
    vi.spyOn(api, 'getWebLogStatus').mockResolvedValue({ ...baseStatus, running: true, campaign: campaign() });
    wrap(<Harness />);
    const bar = await screen.findByRole('region', { name: 'Simulate a learned threat' });
    expect(await within(bar).findByText('Live attack mode')).toBeInTheDocument();
    expect(within(bar).getByText(/random attack SENTRIX has learned/)).toBeInTheDocument();
    fireEvent.click(within(bar).getByRole('button', { name: /Start live attacks/ }));
    await waitFor(() => expect(start).toHaveBeenCalledWith(true));
    const live = await within(bar).findByRole('status');
    expect(live).toHaveTextContent('3 attacks so far');
    expect(live).toHaveTextContent('SQL injection · 24 requests from 203.0.113.34, 198.51.100.7 +1');
    expect(live).toHaveTextContent(/Next attack in \d+ s/);
    expect(within(bar).getByRole('button', { name: /Stop live attacks/ })).toHaveAttribute('aria-pressed', 'true');
    // single-threat buttons stay available
    expect(within(bar).getByRole('button', { name: 'Simulate SQL injection' })).toBeInTheDocument();
  });
});

describe('detected attacks', () => {
  afterEach(() => vi.restoreAllMocks());
  const incident = (over: Partial<Incident> = {}): Incident => ({
    id: 'INC-2026-6113', title: 'Remote Code Execution via Unsafe Shell from 203.0.113.34', severity: 'CRITICAL', status: 'NEW',
    attack_category: 'EXECUTION', mitre_technique: 'T1059.001', source_ip: '203.0.113.34', destination_ip: '10.0.3.50', event_count: 6,
    created_at: new Date(Date.now() - 20_000).toISOString(), updated_at: new Date(Date.now() - 17_000).toISOString(),
    ...over,
  } as Incident);

  it('reads "Sending…" while the notification worker picks a new incident up', () => {
    const act = (deliveries: unknown[]) => ({ email: { enabled: true }, deliveries } as unknown as NotificationActivity);
    const now = Date.now();
    expect(emailStatus('i1', act([]), new Date(now - 20_000).toISOString(), now).label).toBe('Sending…');
    expect(emailStatus('i1', act([]), new Date(now - 5 * 60_000).toISOString(), now).label).toBe('Not emailed');
    expect(emailStatus('i1', act([{ incident_id: 'i1', status: 'SENT' }]), new Date(now).toISOString(), now).label).toBe('Emailed');
  });

  it('shows where each attack came from and opens the full details', async () => {
    vi.spyOn(api, 'getIncidents').mockResolvedValue({ items: [incident()], total: 1, page: 1, page_size: 8, pages: 1 } as never);
    vi.spyOn(api, 'getNotificationActivity').mockResolvedValue({ email: { enabled: true }, deliveries: [], reports: [] } as never);
    vi.spyOn(api, 'getIpSummaries').mockResolvedValue({
      '203.0.113.34': { country: 'Netherlands', country_code: 'NL', city: 'Amsterdam', org: 'Lab Cloud Hosting B.V.', verdict: 'malicious', simulated: true, scope: 'lab' },
    });
    const intel = vi.spyOn(api, 'getIpIntel').mockResolvedValue({
      ip: '203.0.113.34', window_hours: 24,
      geo: {
        ip: '203.0.113.34', valid: true, version: 4, scope: 'lab', simulated: true, note: 'Simulated GeoIP: lab address (RFC 5737).',
        country: 'Netherlands', country_code: 'NL', region: 'North Holland', city: 'Amsterdam', latitude: 52.37, longitude: 4.9,
        timezone: 'Europe/Amsterdam', asn: 'AS64496', org: 'Lab Cloud Hosting B.V.', network: '203.0.113.0/24',
        reputation: { score: 91, verdict: 'malicious', tags: ['Tor exit node'] },
      },
      activity: {
        events: 2, requests: 6, first_seen: new Date().toISOString(), last_seen: new Date().toISOString(),
        signatures: [{ value: 'Learned detection: unexpected process launch', count: 6 }], paths: [{ value: '/api/tools/convert', count: 6 }],
        user_agents: [{ value: 'Mozilla/5.0', count: 6 }], status_codes: [{ value: '500', count: 4 }], methods: [{ value: 'POST', count: 6 }],
        targets: [{ value: '10.0.3.50:443', count: 6 }],
        samples: [{ at: new Date().toISOString(), method: 'POST', host: 'shop.sentrix.lab', path: '/api/tools/convert', query: '', status: 500, user_agent: 'Mozilla/5.0', detail: null }],
      },
      incidents: [],
    });
    wrap(<DetectedPanel />);
    const row = await screen.findByRole('button', { name: /Details of Remote Code Execution/ });
    await waitFor(() => expect(row).toHaveTextContent('NLAmsterdam'));
    expect(row).toHaveTextContent('203.0.113.34');
    expect(row).toHaveTextContent('Sending…');
    fireEvent.click(row);
    await waitFor(() => expect(intel).toHaveBeenCalledWith('203.0.113.34'));
    const attacker = await screen.findByRole('region', { name: 'Attacker' });
    await waitFor(() => expect(attacker).toHaveTextContent('Amsterdam, North Holland, Netherlands'));
    expect(attacker).toHaveTextContent('Lab Cloud Hosting B.V. · AS64496');
    expect(attacker).toHaveTextContent('malicious91/100');
    expect(attacker).toHaveTextContent('Tor exit node');
    expect(attacker).toHaveTextContent('Simulated GeoIP');
    expect(screen.getByRole('region', { name: /What it did/ })).toHaveTextContent('/api/tools/convert');
    expect(screen.getByRole('link', { name: /Open incident/ })).toHaveAttribute('href', '/incidents/INC-2026-6113');
  });

  it('formats a place without repeating a city-state', () => {
    expect(placeOf({ city: 'Singapore', region: 'Singapore', country: 'Singapore' })).toBe('Singapore, Singapore');
    expect(placeOf({ city: null, region: null, country: null })).toBeNull();
  });
});
