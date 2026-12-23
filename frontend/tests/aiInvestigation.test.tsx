import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import React from 'react';
import { AiInvestigationModal } from '@/features/incidents/AiInvestigationModal';
import { InvestigationPage } from '@/features/incidents/InvestigationPage';
import { PremiumModal } from '@/components/ui/PremiumModal';
import { ToastContainer } from '@/components/feedback/ToastContainer';
import { useNotificationStore } from '@/stores/notificationStore';
import { api } from '@/services/api/apiClient';
import type { InvestigationReport, InvestigationStreamEvent } from '@/types';

const wrap = (ui: React.ReactElement, path = '/') =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );

const REPORT: InvestigationReport = {
  incident_id: 'INC-1', title: 'RCE from 203.0.113.34', severity: 'CRITICAL', category: 'EXECUTION', mitre_technique: 'T1059.001',
  generated_at: new Date().toISOString(), model: 'deepseek/deepseek-v4-flash', engine: 'ai',
  executive_summary: '203.0.113.34 sent 210 command-injection requests to /api/ping.',
  attack_narrative: 'The attacker probed /api/ping with shell metacharacters.', impact: 'Critical: code execution on web-01.',
  root_cause: 'The handler passes input to a shell.', recommendations: ['Replace the shell call'], confidence: 0.92,
  attacker: { attacker_ip: '203.0.113.34', target: '10.0.3.50', events: 42, records: 210,
    geo: { ip: '203.0.113.34', valid: true, scope: 'lab', simulated: true, country: 'Russia', country_code: 'RU', city: 'Moscow',
      org: 'Example Hosting', asn: 'AS64498', reputation: { score: 91, verdict: 'malicious', tags: [] } } as never },
  top_paths: [], samples: [], timeline: [{ time: new Date().toISOString(), what: 'GET /api/ping → 500' }],
  indicators: [{ type: 'IP address', value: '203.0.113.34', note: 'Attacker source' }],
  learned_detections: [{ name: 'Shell metacharacters', events: 42, confidence: 0.9 }],
  hypotheses: [{ title: 'Injection succeeded', confidence: 0.82, supporting_evidence: ['200 answers'] }], gaps: ['No EDR on web-01'],
  citations: [{ title: 'MITRE T1059' }],
  response: { containment_steps: [{ action: 'SIMULATED_FIREWALL_BLOCK', target: '203.0.113.34', description: 'Block the source' }],
    eradication_steps: [], recovery_steps: [], requires_human_approval: true },
};

describe('AI investigation modal', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows live reasoning steps, then the attack report', async () => {
    let emit: (e: InvestigationStreamEvent) => void = () => undefined;
    let finish: () => void = () => undefined;
    vi.spyOn(api, 'streamInvestigation').mockImplementation((_id, onEvent) => {
      emit = onEvent;
      return new Promise<void>((resolve) => { finish = resolve; });
    });
    const onFinished = vi.fn();
    wrap(<AiInvestigationModal incidentId="INC-1" open onClose={() => undefined} onFinished={onFinished} />);
    expect(api.streamInvestigation).toHaveBeenCalledWith('INC-1', expect.any(Function), expect.any(AbortSignal));
    expect(screen.getByRole('status')).toHaveTextContent('SENTRIX agents are thinking');

    act(() => {
      emit({ type: 'start', run_id: 'run_1', model: 'deepseek/deepseek-v4-flash', steps: [], incident: { id: 'INC-1', title: 'x', severity: 'CRITICAL' } });
      emit({ type: 'step', id: 'context', status: 'active' });
      emit({ type: 'thought', step: 'context', text: 'Attacker source 203.0.113.34 (Moscow, Russia).' });
    });
    const steps = screen.getByRole('list', { name: 'Reasoning steps' });
    expect(within(steps).getByText('Attacker source 203.0.113.34 (Moscow, Russia).')).toBeInTheDocument();
    expect(screen.getByText(/model: deepseek\/deepseek-v4-flash/)).toBeInTheDocument();

    act(() => {
      emit({ type: 'step', id: 'context', status: 'done', detail: '4 events · 203.0.113.34' });
      emit({ type: 'step', id: 'triage', status: 'active' });
    });
    expect(screen.getByText('4 events · 203.0.113.34')).toBeInTheDocument();
    expect(screen.getByText('1 of 6 stages')).toBeInTheDocument();

    act(() => {
      emit({ type: 'report', report: REPORT, run_id: 'run_1', duration_ms: 8200 });
      emit({ type: 'done', run_id: 'run_1' });
      finish();
    });
    const report = await screen.findByLabelText('Investigation report');
    expect(within(report).getByText(REPORT.executive_summary)).toBeInTheDocument();
    expect(within(report).getByText('Moscow, Russia (simulated)')).toBeInTheDocument();
    expect(within(report).getByText('SIMULATED_FIREWALL_BLOCK')).toBeInTheDocument();
    expect(within(report).getByText('Replace the shell call')).toBeInTheDocument();
    expect(within(report).getByText(/Written by deepseek/)).toBeInTheDocument();
    expect(onFinished).toHaveBeenCalled();
  });

  it('shows an error with a retry', async () => {
    const stream = vi.spyOn(api, 'streamInvestigation').mockImplementation(async (_id, onEvent) => {
      onEvent({ type: 'error', message: 'The investigation could not finish (RuntimeError).' });
    });
    wrap(<AiInvestigationModal incidentId="INC-1" open onClose={() => undefined} />);
    expect(await screen.findByText(/could not finish/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Try again/ }));
    await waitFor(() => expect(stream).toHaveBeenCalledTimes(2));
  });
});

describe('modal, toast and investigation page fixes', () => {
  afterEach(() => vi.restoreAllMocks());

  it('keeps the modal inside the viewport with a close button that is always visible', () => {
    const onClose = vi.fn();
    render(
      <PremiumModal isOpen onClose={onClose} title="Attack details">
        <div style={{ height: 3000 }}>long content</div>
      </PremiumModal>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Attack details' });
    const panel = dialog.querySelector('.max-h-\\[calc\\(100dvh-1\\.5rem\\)\\]');
    expect(panel).not.toBeNull();
    expect(screen.getByText('long content').parentElement).toHaveClass('overflow-y-auto');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('renders toasts on theme surfaces with readable text', () => {
    render(<ToastContainer />);
    act(() => {
      useNotificationStore.getState().addToast({ type: 'success', title: 'Response Plan Approved', message: 'Incident marked CONTAINED.' });
    });
    const toast = screen.getByRole('status');
    expect(toast).toHaveClass('bg-raised');
    expect(toast.className).not.toMatch(/#101F18/);
    expect(within(toast).getByText('Response Plan Approved')).toBeInTheDocument();
    expect(within(toast).getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();
  });

  it('has no model picker on the investigation page: it uses the configured model', async () => {
    vi.spyOn(api, 'getIncident').mockResolvedValue({ id: 'INC-1', title: 'RCE', severity: 'CRITICAL', status: 'OPEN' } as never);
    vi.spyOn(api, 'getAgentRuns').mockResolvedValue({ items: [], total: 0, page: 1, page_size: 20, pages: 1 } as never);
    const trigger = vi.spyOn(api, 'triggerInvestigation').mockResolvedValue({ id: 'run_1' } as never);
    wrap(
      <Routes>
        <Route path="/incidents/:incidentId/investigation" element={<InvestigationPage />} />
      </Routes>,
      '/incidents/INC-1/investigation',
    );
    const run = await screen.findByRole('button', { name: /Re-Run Multi-Agent Pipeline/ });
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByText(/Llama 3.1 70B/)).toBeNull();
    fireEvent.click(run);
    await waitFor(() => expect(trigger).toHaveBeenCalledWith('INC-1'));
  });
});
