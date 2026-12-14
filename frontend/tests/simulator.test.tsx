import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { api } from '../src/services/api/apiClient';
import { SimulatorPage } from '../src/features/simulator/SimulatorPage';
import type { SimulatorScenario, SimulatorStatus } from '../src/types';

const scenario = (over: Partial<SimulatorScenario>): SimulatorScenario => ({
  key: 'SQLI', name: 'Web API SQL Injection Infiltration', category: 'Initial Access',
  description: 'SQL injection fragments', vector: "GET /api/v1/customers?id=1' OR '1'='1", mitre: 'T1190',
  severity: 'CRITICAL', event_type: 'SQL_INJECTION', learned: true, detectable_patterns: 5, known_patterns: 7,
  documents: ['MITRE ATT&CK T1190: Exploit Public-Facing Application (SQL Injection)'], ...over,
});

const status: SimulatorStatus = { is_running: false, active_scenario: 'BRUTE_FORCE', rate_per_minute: 12, total_events_generated: 0 };

function setup(scenarios: SimulatorScenario[]) {
  vi.spyOn(api, 'getSimulatorStatus').mockResolvedValue(status);
  vi.spyOn(api, 'getSimulatorScenarios').mockResolvedValue(scenarios);
  const burst = vi.spyOn(api, 'triggerSimulatorBurst').mockResolvedValue({ incidents_affected: [] });
  const toggle = vi.spyOn(api, 'toggleSimulator').mockResolvedValue({ ...status, is_running: true });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <SimulatorPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { burst, toggle };
}

afterEach(() => vi.restoreAllMocks());

describe('SimulatorPage', () => {
  it('offers only learned attacks and shows where they were learned', async () => {
    const { burst } = setup([
      scenario({}),
      scenario({ key: 'EXFILTRATION', name: 'Covert Data Exfiltration via DNS Tunnel', learned: false, documents: [] }),
    ]);
    expect(await screen.findByRole('heading', { name: 'Web API SQL Injection Infiltration' })).toBeInTheDocument();
    expect(screen.queryByText('Covert Data Exfiltration via DNS Tunnel')).not.toBeInTheDocument();
    expect(screen.getByText(/from MITRE ATT&CK T1190/)).toBeInTheDocument();
    expect(screen.getByText(/1 more attack will appear here once SENTRIX learns it/)).toBeInTheDocument();
    // Vectors are rendered as text, never as HTML.
    expect(screen.getByText("GET /api/v1/customers?id=1' OR '1'='1")).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Inject Burst/ }));
    await waitFor(() => expect(burst).toHaveBeenCalledWith('SQLI', 5));
  });

  it('starts the auto feeder on a learned scenario, not the unlearned default', async () => {
    const { toggle } = setup([scenario({})]);
    await screen.findByRole('heading', { name: 'Web API SQL Injection Infiltration' });
    fireEvent.click(screen.getByRole('button', { name: /Start Auto Feeder/ }));
    await waitFor(() => expect(toggle).toHaveBeenCalledWith(true, 'SQLI'));
  });

  it('explains how to unlock attacks when nothing is learned', async () => {
    setup([scenario({ learned: false, documents: [] })]);
    expect(await screen.findByText('No attacks learned yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Go to Knowledge/ })).toHaveAttribute('href', '/knowledge');
    expect(screen.getByRole('button', { name: /Start Auto Feeder/ })).toBeDisabled();
  });
});
