import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { api } from '../src/services/api/apiClient';
import { useAuthStore } from '../src/stores/authStore';
import { LearnedDetectionsPage } from '../src/features/knowledge/detections/LearnedDetectionsPage';
import { DocumentPipeline } from '../src/features/knowledge/threats/PipelineSteps';
import { tokenize } from '../src/features/knowledge/threats/CodeEditor';
import type {
  EmulationDetail,
  EmulationRunResult,
  EmulationSummary,
  LearningSummary,
  ThreatDetail,
  ThreatPipelineRun,
  ThreatSummary,
} from '../src/types';

const CODE = 'def generate(ctx):\n    for i in range(ctx.count):\n        yield ctx.web("GET", "/api/directory", query="user=*)(uid=*")\n';

const summaryRow: ThreatSummary = {
  id: 't-ldap', key: 'LDAP_INJECTION', name: 'LDAP injection', kind: 'ATTACK', source: 'LEARNED', category: 'INITIAL_ACCESS',
  mitre_technique: 'T1190', severity: 'HIGH', event_type: 'LDAP_INJECTION', description: 'Directory filter injection.',
  surfaces: ['WEB'], learned_by: 'threat-analyst:openrouter/test', patterns: 2, detectable_patterns: 2, evidence_count: 1,
  emulations: { WEB: { approved: null, pending: 1, latest_status: 'AWAITING_APPROVAL' } }, pending_approval: 1,
  created_at: '2026-12-15T00:00:00Z', updated_at: '2026-12-15T00:00:00Z',
};

const version = (over: Partial<EmulationSummary>): EmulationSummary => ({
  id: 'e2', threat_id: 't-ldap', surface: 'WEB', version: 2, name: 'LDAP filter probes', description: 'Probes the directory search.',
  status: 'AWAITING_APPROVAL', authored_by: 'emulation-engineer:openrouter/test', change_note: 'First version', parent_id: null,
  rate_per_second: 4, approved_by: null, approved_at: null, review_note: null, created_at: '2026-12-15T00:00:00Z',
  updated_at: '2026-12-15T00:00:00Z', code_sha256: 'abc', passed: true, failure: null, attempts: 2, ...over,
});

const threat: ThreatDetail = {
  ...summaryRow, procedure: ['Find a login or search form backed by LDAP', 'Inject filter metacharacters'], observables: {},
  evidence: [{ document_id: 'doc-ldap', title: 'LDAP injection research', quote: 'LDAP injection appends *)(uid=*' }],
  first_document_id: 'doc-ldap', triggers: ['ldap injection'], watch: [],
  patterns: [{ id: 'p1', kind: 'SIGNATURE', name: 'LDAP filter break-out', pattern: '\\*\\)\\(uid=', match_field: 'query', status: 'ACTIVE',
    learned_by: 'heuristic', hits: 0, document_id: 'doc-ldap', document_title: 'LDAP injection research', threshold_count: null, threshold_window_seconds: null }],
  emulations: [version({}), version({ id: 'e1', version: 1, status: 'FAILED', passed: false, failure: 'execution' })],
};

const detail: EmulationDetail = {
  ...version({}), code: CODE, runs: [],
  verification: {
    passed: true, failure: null, issues: [], feedback: '', logs: [], duration_ms: 120, faithfulness: { score: 0.9 },
    checks: [
      { name: 'policy', status: 'pass', detail: 'only SDK calls and allowed imports' },
      { name: 'execution', status: 'pass', detail: '80 records in 40 ms' },
      { name: 'telemetry', status: 'pass', detail: '80 well-formed records' },
      { name: 'detection', status: 'pass', detail: 'threat recall 100%' },
      { name: 'faithfulness', status: 'pass', detail: 'judge score 0.90' },
    ],
    score: { records: 80, attack_records: 80, threat_recall: 1, detected_sources: 1, attack_sources: 1, false_alarms: 0, false_alarm_rate: 0, requests_to_detect: 1 },
    attempts: [
      { attempt: 1, author: 'agent', passed: false, failure: 'execution', detail: 'ZeroDivisionError on line 2' },
      { attempt: 2, author: 'agent', passed: true, failure: null, detail: 'all checks passed' },
    ],
  },
  sample_output: [],
};

const runResult: EmulationRunResult = {
  id: 'r1', emulation_id: 'e2', purpose: 'MANUAL', started_by: 'admin', ok: true, error: null, records: 2, duration_ms: 35,
  created_at: '2026-12-15T00:00:00Z', logs: ['generated 2'], issues: [],
  score: { records: 2, attack_records: 2, threat_recall: 0.5, detected_sources: 1, attack_sources: 1, false_alarms: 0, false_alarm_rate: 0 },
  output: [
    { method: 'GET', path: '/api/directory', query: 'user=*)(uid=*', status: 400, client_ip: '203.0.113.7', user_agent: 'curl', message: 'Bad filter',
      threat: { scenario: 'LDAP_INJECTION', category: 'INITIAL_ACCESS', signature: 'filter', mitre: 'T1190', severity: 'HIGH', kind: 'ATTACK' },
      detections: [{ pattern_id: 'p1', name: 'LDAP filter break-out', kind: 'SIGNATURE', category: 'INITIAL_ACCESS', severity: 'HIGH',
        event_type: 'LDAP_INJECTION', confidence: 0.6, matched: '*)(uid=', threat_key: 'LDAP_INJECTION' }] },
    { method: 'GET', path: '/api/directory', query: 'user=admin', status: 200, client_ip: '203.0.113.7', user_agent: 'curl', message: 'OK',
      threat: { scenario: 'LDAP_INJECTION', category: 'INITIAL_ACCESS', signature: 'recon', mitre: 'T1190', severity: 'HIGH', kind: 'ATTACK' },
      detections: [] },
  ],
};

const summary = {
  total: 0, documents: 0, by_kind: {}, by_status: { ACTIVE: 0, DISABLED: 0, NOISY: 0 }, hits: 0, true_positives: 0,
  false_positives: 0, techniques: [], live_matcher: { active: 0, by_kind: {} },
} as unknown as LearningSummary;

function renderLab(role = 'admin', path = '/knowledge/detections?tab=threats') {
  useAuthStore.setState({ user: { id: 'u1', username: 'admin', role } as never });
  vi.spyOn(api, 'getLearningSummary').mockResolvedValue(summary);
  vi.spyOn(api, 'getLearnedPatterns').mockResolvedValue([]);
  vi.spyOn(api, 'getThreats').mockResolvedValue([summaryRow]);
  vi.spyOn(api, 'getThreat').mockResolvedValue(threat);
  vi.spyOn(api, 'getEmulation').mockResolvedValue(detail);
  vi.spyOn(api, 'getPipelineRuns').mockResolvedValue([]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <LearnedDetectionsPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => vi.restoreAllMocks());

describe('Threats & emulations tab', () => {
  it('shows a learned threat, its AI-written code and verification, and lets an admin approve it', async () => {
    const approve = vi.spyOn(api, 'approveEmulation').mockResolvedValue(version({ status: 'APPROVED' }));
    renderLab();

    expect(await screen.findByRole('heading', { name: 'LDAP injection' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Threats & emulations/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Inject filter metacharacters')).toBeInTheDocument();
    expect(screen.getByText('LDAP injection research')).toBeInTheDocument();

    const code = (await screen.findByLabelText('Emulation code')) as HTMLTextAreaElement;
    expect(code.value).toContain('def generate(ctx)');
    expect(code).toHaveAttribute('readonly');
    const report = screen.getByTestId('verification-report');
    expect(within(report).getByText('SENTRIX detects it')).toBeInTheDocument();
    expect(within(report).getByText(/2 attempts/)).toBeInTheDocument();

    const gate = screen.getByTestId('approval-gate');
    fireEvent.change(within(gate).getByLabelText('Review note'), { target: { value: 'looks right' } });
    fireEvent.click(within(gate).getByRole('button', { name: /Approve & publish/ }));
    await waitFor(() => expect(approve).toHaveBeenCalledWith('e2', 'looks right'));
  });

  it('runs the code in the sandbox and shows what was detected and missed', async () => {
    const run = vi.spyOn(api, 'runEmulation').mockResolvedValue(runResult);
    renderLab();

    fireEvent.click(await screen.findByRole('button', { name: /Run in sandbox/ }));
    await waitFor(() => expect(run).toHaveBeenCalledWith('e2', { count: 80 }));
    const table = await screen.findByRole('table', { name: 'Generated records' });
    expect(within(table).getByText('detected')).toBeInTheDocument();
    expect(within(table).getByText('missed')).toBeInTheDocument();
    expect(screen.getByText('50%')).toBeInTheDocument(); // threat recall tile
    expect(screen.getByText('generated 2')).toBeInTheDocument(); // print() output
  });

  it('asks the AI to rewrite with a short instruction, or saves a hand edit as a new version', async () => {
    const rewrite = vi.spyOn(api, 'rewriteEmulation').mockResolvedValue({ run_id: 'run1', dispatch: 'queued' });
    const save = vi.spyOn(api, 'saveEmulationEdit').mockResolvedValue({ run_id: 'run2', dispatch: 'queued' });
    renderLab();

    const box = await screen.findByLabelText(/Rewrite with AI/);
    fireEvent.change(box, { target: { value: 'add a slow low-volume phase' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rewrite' }));
    await waitFor(() => expect(rewrite).toHaveBeenCalledWith('e2', 'add a slow low-volume phase'));

    fireEvent.click(screen.getByRole('button', { name: /Edit/ }));
    const editor = screen.getByLabelText('Edit emulation code');
    const saveButton = screen.getByRole('button', { name: /Save as v3 & verify/ });
    expect(saveButton).toBeDisabled(); // nothing changed yet
    fireEvent.change(editor, { target: { value: `${CODE}# tuned\n` } });
    fireEvent.change(screen.getByLabelText('Change note'), { target: { value: 'tuned' } });
    fireEvent.click(saveButton);
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith('t-ldap', { surface: 'WEB', code: `${CODE}# tuned\n`, change_note: 'tuned', base_id: 'e2', rate_per_second: 4 })
    );
  });

  it('lets analysts run emulations but not approve, edit or rewrite them', async () => {
    renderLab('analyst');
    expect(await screen.findByRole('button', { name: /Run in sandbox/ })).toBeInTheDocument();
    expect(screen.getByText('Waiting for an administrator.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve & publish/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Edit/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Rewrite with AI/)).not.toBeInTheDocument();
  });
});

describe('Training pipeline display', () => {
  it('shows each stage of a knowledge document’s threat pipeline and links to the approval', async () => {
    const run: ThreatPipelineRun = {
      id: 'run1', document_id: 'doc-ldap', document_title: 'LDAP injection research', threat_id: null, threat_key: null,
      trigger: 'TRAINING', status: 'AWAITING_APPROVAL', stage: 'AWAITING_APPROVAL',
      summary: { new_threats: ['LDAP_INJECTION'], emulation_ids: ['e2'] }, created_at: '2026-12-15T00:00:00Z', updated_at: '2026-12-15T00:00:00Z',
      steps: [
        { stage: 'DISCOVER', status: 'done', message: 'new threat(s) learned: LDAP_INJECTION', threat: null, at: '2026-12-15T00:00:00Z' },
        { stage: 'DETECT', status: 'done', message: 'Detections validated and live: LDAP_INJECTION (2)', threat: null, at: '2026-12-15T00:00:01Z' },
        { stage: 'EMULATE', status: 'done', message: '1 emulation(s) to build', threat: null, at: '2026-12-15T00:00:02Z' },
        { stage: 'VERIFY', status: 'done', message: 'Verified', threat: 'LDAP_INJECTION', at: '2026-12-15T00:00:03Z' },
        { stage: 'AWAITING_APPROVAL', status: 'waiting', message: 'LDAP filter probes v2 passed verification', threat: 'LDAP_INJECTION', at: '2026-12-15T00:00:04Z' },
      ],
    };
    vi.spyOn(api, 'getPipelineRuns').mockResolvedValue([run]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <DocumentPipeline documentId="doc-ldap" />
        </MemoryRouter>
      </QueryClientProvider>
    );
    expect(await screen.findByText('Threat pipeline')).toBeInTheDocument();
    const stages = screen.getByRole('list', { name: 'Pipeline stages' });
    for (const label of ['Threat Analyst', 'Detections', 'Emulation Engineer', 'Verifier', 'Your approval', 'Published']) {
      expect(within(stages).getByText(label)).toBeInTheDocument();
    }
    expect(screen.getByText('New threat learned: LDAP_INJECTION')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Review and approve/ })).toHaveAttribute('href', '/knowledge/detections?tab=threats&filter=pending');
  });
});

describe('code highlighter', () => {
  it('classifies Python tokens without losing text', () => {
    const tokens = tokenize(CODE);
    expect(tokens.map((t) => t.text).join('')).toBe(CODE);
    expect(tokens.find((t) => t.text === 'def')?.kind).toBe('keyword');
    expect(tokens.find((t) => t.text === 'generate')?.kind).toBe('def');
    expect(tokens.find((t) => t.text === 'ctx.web')?.kind).toBe('sdk');
    expect(tokens.find((t) => t.text === '"/api/directory"')?.kind).toBe('string');
  });
});
