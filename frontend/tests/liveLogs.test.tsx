import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { api } from '../src/services/api/apiClient';
import { LiveLogsPage } from '../src/features/weblogs/LiveLogsPage';
import { combinedLogLine, matchesFilter, statusClass, LEVELS, STATUS_CLASSES } from '../src/features/weblogs/logEncoding';
import type { WebLogRecord, WebLogStats, WebLogStatus, WebLogStreamEvent } from '../src/types';

const rec = (over: Partial<WebLogRecord>): WebLogRecord => ({
  id: Math.random().toString(16).slice(2),
  timestamp: '2026-12-14T10:00:00.000Z',
  host: 'shop.sentrix.lab',
  method: 'GET',
  path: '/products/1001',
  query: '',
  status: 200,
  latency_ms: 42,
  bytes: 2048,
  client_ip: '10.20.4.11',
  user_agent: 'Mozilla/5.0',
  referer: '-',
  level: 'INFO',
  message: 'OK',
  threat: null,
  ...over,
});

const records: WebLogRecord[] = [
  rec({ id: 'a', path: '/', status: 200 }),
  rec({ id: 'b', path: '/api/auth/login', method: 'POST', status: 401, level: 'WARN', client_ip: '203.0.113.9',
        message: 'Invalid credentials',
        threat: { scenario: 'CREDENTIAL_STUFFING', category: 'CREDENTIAL_ACCESS', signature: 'Repeated failed logins', mitre: 'T1110.004', severity: 'HIGH' } }),
  rec({ id: 'c', path: '/api/products', query: "id=1'+OR+'1'='1", status: 403, level: 'CRITICAL', client_ip: '192.0.2.50',
        event_id: 'evt-123',
        detections: [{ pattern_id: 'p1', name: 'SQL tautology (OR 1=1)', kind: 'SIGNATURE', category: 'INITIAL_ACCESS',
                       mitre_technique: 'T1190', severity: 'CRITICAL', event_type: 'SQL_INJECTION', confidence: 0.75, matched: "' or '1'='1" }],
        threat: { scenario: 'SQLI_PROBE', category: 'INITIAL_ACCESS', signature: 'SQL injection signature in query', mitre: 'T1190', severity: 'CRITICAL' } }),
  rec({ id: 'd', path: '/api/checkout', method: 'POST', status: 503, level: 'ERROR', latency_ms: 2400, message: 'Service unavailable' }),
];

const status: WebLogStatus = {
  running: false, rate_per_second: 6, scenarios: {}, host: 'shop.sentrix.lab', buffered: 4, started_at: null,
  total_records: 4, escalated_events: 1, subscribers: 1,
};

const stats: WebLogStats = {
  window_seconds: 60, requests: 4, rps: 0.4,
  status_classes: { '2xx': 1, '3xx': 0, '4xx': 2, '5xx': 1 },
  levels: { INFO: 1, WARN: 1, ERROR: 1, CRITICAL: 1 },
  threats: { SQLI_PROBE: 1, CREDENTIAL_STUFFING: 1 },
  unique_clients: 3, p95_latency_ms: 2400,
  top_paths: [{ path: '/api/products', count: 2 }],
  top_clients: [{ client_ip: '192.0.2.50', count: 2, flagged: true }],
  series: Array.from({ length: 60 }, (_, i) => ({ t: i - 59, '2xx': i % 3, '3xx': 0, '4xx': i % 2, '5xx': 0 })),
  escalated_events: 7,
  running: false,
  detection: {
    learned_patterns: 42, patterns_by_kind: { SIGNATURE: 20 }, attack_requests: 2, detected_attack_requests: 1,
    missed_attack_requests: 1, false_alarms: 0, attack_sources: 2, detected_sources: 1, source_recall: 0.5,
    recall: 0.5, precision: 1,
    by_scenario: {
      SQLI_PROBE: { total: 1, detected: 1, sources: 1, detected_sources: 1, requests_to_detect: 1 },
      CREDENTIAL_STUFFING: { total: 1, detected: 0, sources: 1, detected_sources: 0, requests_to_detect: null },
    },
    top_patterns: [{ pattern_id: 'p1', name: 'SQL tautology (OR 1=1)', hits: 1 }],
  },
};

function setup() {
  let emit: (e: WebLogStreamEvent) => void = () => {};
  vi.spyOn(api, 'streamWebLogs').mockImplementation((onEvent, signal) => {
    emit = onEvent;
    onEvent({ type: 'snapshot', records, status });
    return new Promise<void>((resolve) => signal?.addEventListener('abort', () => resolve()));
  });
  vi.spyOn(api, 'getWebLogStats').mockResolvedValue(stats);
  vi.spyOn(api, 'getWebLogScenarios').mockResolvedValue([
    { key: 'SQLI_PROBE', name: 'SQL injection probes', description: 'Probes', category: 'INITIAL_ACCESS', mitre: 'T1190', severity: 'CRITICAL', max_rate: 4,
      learned: true, operational: false, detectable_patterns: 6, learned_from: ['MITRE ATT&CK T1190'] },
    { key: 'XSS_PROBE', name: 'Cross-site scripting probes', description: 'XSS', category: 'INITIAL_ACCESS', mitre: 'T1189', severity: 'HIGH', max_rate: 3,
      learned: false, operational: false, detectable_patterns: 0, learned_from: [] },
    { key: 'ERROR_STORM', name: 'Upstream outage', description: '5xx burst', category: 'AVAILABILITY', mitre: null, severity: 'MEDIUM', max_rate: 6,
      learned: true, operational: true, detectable_patterns: 0, learned_from: [] },
  ]);
  const control = vi.spyOn(api, 'controlWebLogs').mockImplementation(async (body) => ({ ...status, ...('running' in body ? { running: !!body.running } : {}) }));
  const burst = vi.spyOn(api, 'burstWebLogs').mockResolvedValue({ scenario: 'SQLI_PROBE', records: 20, escalated: 1 });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <LiveLogsPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { emit: (e: WebLogStreamEvent) => act(() => emit(e)), control, burst };
}

const rows = () => within(screen.getByTestId('log-rows')).queryAllByRole('row');

afterEach(() => vi.restoreAllMocks());

describe('log encoding', () => {
  it('classifies status codes, filters and formats combined log lines', () => {
    expect([200, 304, 404, 503].map(statusClass)).toEqual(['2xx', '3xx', '4xx', '5xx']);
    const all = { levels: new Set(LEVELS), classes: new Set(STATUS_CLASSES), threatsOnly: false, search: '' };
    expect(records.filter((r) => matchesFilter(r, all))).toHaveLength(4);
    // "Detected only" follows SENTRIX's learned detections, not the simulator's labels.
    expect(records.filter((r) => matchesFilter(r, { ...all, threatsOnly: true })).map((r) => r.id)).toEqual(['c']);
    expect(records.filter((r) => matchesFilter(r, { ...all, search: 'tautology' })).map((r) => r.id)).toEqual(['c']);
    expect(records.filter((r) => matchesFilter(r, { ...all, search: '503' })).map((r) => r.id)).toEqual(['d']);
    expect(records.filter((r) => matchesFilter(r, { ...all, search: 'sql injection' })).map((r) => r.id)).toEqual(['c']);
    expect(combinedLogLine(records[2])).toBe(
      `192.0.2.50 - - [14/Dec/2026:10:00:00 +0000] "GET /api/products?id=1'+OR+'1'='1 HTTP/1.1" 403 2048 "-" "Mozilla/5.0"`
    );
  });
});

describe('LiveLogsPage', () => {
  it('asks once per session whether to watch the logs or the 3D agents', async () => {
    sessionStorage.clear();
    localStorage.clear();
    setup();
    const dialog = await screen.findByText('How do you want to watch?');
    expect(dialog).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Watch the agents work \(3D\)/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Watch the agents \(3D\)/ })).toHaveAttribute('href', '/knowledge/agents');
    fireEvent.click(screen.getByRole('button', { name: /See live logs here/ }));
    await waitFor(() => expect(screen.queryByText('How do you want to watch?')).not.toBeInTheDocument());
    expect(sessionStorage.getItem('sentrix.logs.watchPrompt')).toBe('1');
  });

  it('streams colour-coded rows, KPIs and live batches', async () => {
    const { emit } = setup();
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(rows().map((r) => r.getAttribute('data-level'))).toEqual(['INFO', 'WARN', 'CRITICAL', 'ERROR']);
    expect(await screen.findByText('FLAGGED')).toBeInTheDocument();
    expect(screen.getByTitle(/Security events raised by learned detections/)).toHaveTextContent('7');
    const coverage = screen.getByRole('region', { name: 'Detection coverage' });
    expect(coverage).toHaveTextContent('1/2');
    expect(within(coverage).getByText(/missed: not learned yet/)).toBeInTheDocument();
    expect(within(coverage).getByText(/1\/1 caught · after 1 req/)).toBeInTheDocument();
    expect(screen.getByText(/undetected · Repeated failed logins/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Requests per second/ })).toBeInTheDocument();

    emit({ type: 'batch', records: [rec({ id: 'e', path: '/healthz' })] });
    await waitFor(() => expect(rows()).toHaveLength(5));
    emit({ type: 'cleared' });
    await waitFor(() => expect(rows()).toHaveLength(0));
  });

  it('filters by level, status class, threats and search', async () => {
    setup();
    await waitFor(() => expect(rows()).toHaveLength(4));
    fireEvent.click(screen.getByRole('button', { name: /Detected only/ }));
    expect(rows()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /Detected only/ }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Levels' })).getByRole('button', { name: /Info/ }));
    expect(rows()).toHaveLength(3);
    fireEvent.click(within(screen.getByRole('group', { name: 'Status classes' })).getByRole('button', { name: /5xx/ }));
    expect(rows()).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Filter logs'), { target: { value: '192.0.2.50' } });
    expect(rows()).toHaveLength(1);
  });

  it('pausing freezes the view and counts new lines', async () => {
    const { emit } = setup();
    await waitFor(() => expect(rows()).toHaveLength(4));
    fireEvent.click(screen.getByRole('button', { name: 'Pause view' }));
    emit({ type: 'batch', records: [rec({ id: 'f' }), rec({ id: 'g' })] });
    expect(await screen.findByRole('button', { name: 'Resume (2 new)' })).toBeInTheDocument();
    expect(rows()).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: 'Resume (2 new)' }));
    await waitFor(() => expect(rows()).toHaveLength(6));
  });

  it('opens a record with its threat classification and escalated event link', async () => {
    setup();
    await waitFor(() => expect(rows()).toHaveLength(4));
    fireEvent.click(rows()[2]);
    const detail = await screen.findByLabelText('Log record detail');
    expect(within(detail).getByLabelText('SENTRIX detection')).toHaveTextContent('SQL tautology (OR 1=1)');
    expect(within(detail).getByLabelText('Simulator ground truth')).toHaveTextContent('SQL injection signature in query');
    expect(within(detail).getByLabelText('Simulator ground truth')).toHaveTextContent('✓ detected');
    expect(within(detail).getByRole('link', { name: /Escalated to security event/ })).toHaveAttribute('href', '/events/evt-123');
    expect(within(detail).getByText(/HTTP\/1.1" 403/)).toBeInTheDocument();
    fireEvent.click(within(detail).getByRole('button', { name: 'Close detail' }));
    await waitFor(() => expect(screen.getByLabelText('Traffic simulator')).toBeInTheDocument());
  });

  it('drives the generator: start, scenario toggle and burst', async () => {
    const { control, burst } = setup();
    await waitFor(() => expect(rows()).toHaveLength(4));
    fireEvent.click(screen.getByRole('button', { name: 'Start traffic' }));
    await waitFor(() => expect(control).toHaveBeenCalledWith({ running: true }));
    expect(await screen.findByRole('button', { name: 'Stop traffic' })).toBeInTheDocument();

    fireEvent.click(await screen.findByRole('switch', { name: 'SQL injection probes' }));
    await waitFor(() => expect(control).toHaveBeenCalledWith({ scenarios: { SQLI_PROBE: 0.5 } }));
    fireEvent.click(screen.getAllByRole('button', { name: /Burst/ })[0]);
    await waitFor(() => expect(burst).toHaveBeenCalledWith('SQLI_PROBE', 20));
  });

  it('lists only learned attacks, with operational conditions apart', async () => {
    setup();
    const panel = await screen.findByLabelText('Traffic simulator');
    expect(await within(panel).findByRole('switch', { name: 'SQL injection probes' })).toBeInTheDocument();
    expect(within(panel).queryByRole('switch', { name: 'Cross-site scripting probes' })).not.toBeInTheDocument();
    expect(within(panel).getByText(/Learned from MITRE ATT&CK T1190/)).toBeInTheDocument();
    expect(within(panel).getByText(/1 more attack unlocks once SENTRIX learns it/)).toBeInTheDocument();
    expect(within(panel).getByText('Operational conditions')).toBeInTheDocument();
    expect(within(panel).getByRole('switch', { name: 'Upstream outage' })).toBeInTheDocument();
  });
});
