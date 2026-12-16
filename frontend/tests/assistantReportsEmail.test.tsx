import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { api } from '../src/services/api/apiClient';
import { useAuthStore } from '../src/stores/authStore';
import { useNotificationStore } from '../src/stores/notificationStore';
import { AssistantPage } from '../src/features/assistant/AssistantPage';
import { EmailSettingsPage } from '../src/features/settings/EmailSettingsPage';
import { ReportsPage } from '../src/features/reports/ReportsPage';
import { ReportDetailPage } from '../src/features/reports/ReportDetailPage';
import { Markdown } from '../src/components/ui/Markdown';
import type { ChatMessage, ChatStreamEvent, EmailSettingsView, Report } from '../src/types';

const NOW = new Date().toISOString();

function renderAt(path: string, routes: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>{routes}</Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  useNotificationStore.setState({ notifications: [] } as never);
});

// ------------------------------------------------------------------------------ assistant
const assistantAnswer: ChatMessage = {
  id: 'm2', session_id: 's1', role: 'assistant', content: 'md', model: 'openrouter/test', created_at: NOW, citations: [],
  blocks: [
    { type: 'stats', items: [{ label: 'Open incidents', value: '2', tone: 'warning' }, { label: 'New in 24 h', value: '3' }] },
    { type: 'text', markdown: 'The latest incident is **INC-2026-1111**.' },
    {
      type: 'incidents', title: 'Latest incidents', filter: {}, rows: [{
        id: 'INC-2026-1111', title: 'SQL injection from 198.51.100.7', severity: 'CRITICAL', status: 'NEW', category: 'INITIAL_ACCESS',
        mitre: 'T1190', source_ip: '198.51.100.7', target: '10.0.3.50', events: 12, threat: 'SQL injection', threat_key: 'SQL_INJECTION',
        first_seen: NOW, last_seen: NOW, report_id: 'auto-INC-2026-1111', approved: false,
      }],
    },
    {
      type: 'question', id: 'range', prompt: 'Which incident should I contain?', kind: 'single', allow_other: false,
      options: [{ label: 'INC-2026-1111', value: 'INC-2026-1111', description: 'SQL injection' }, { label: 'INC-2026-2222', value: 'INC-2026-2222' }],
    },
  ],
};

describe('SOC Assistant generative UI', () => {
  it('renders blocks and answers a multiple-choice question in the conversation', async () => {
    vi.spyOn(api, 'getChatSessions').mockResolvedValue([{ id: 's1', title: 'Latest incidents', created_at: NOW, updated_at: NOW }] as never);
    vi.spyOn(api, 'getChatMessages').mockResolvedValue([
      { id: 'm1', session_id: 's1', role: 'user', content: 'What happened?', created_at: NOW },
      assistantAnswer,
    ]);
    const send = vi.spyOn(api, 'streamChatMessage').mockResolvedValue(undefined);
    renderAt('/assistant/s1', <Route path="/assistant/:sessionId" element={<AssistantPage />} />);

    expect(await screen.findByText('Open incidents')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Latest incidents' })).toHaveTextContent('198.51.100.7');
    expect(screen.getByRole('link', { name: 'Report for INC-2026-1111' })).toHaveAttribute('href', '/reports/auto-INC-2026-1111');
    expect(screen.getByText('openrouter/test')).toBeInTheDocument();

    const q = screen.getByRole('region', { name: 'Which incident should I contain?' });
    const go = within(q).getByRole('button', { name: /Continue/ });
    expect(go).toBeDisabled();
    fireEvent.click(within(q).getByRole('radio', { name: /INC-2026-1111/ }));
    fireEvent.click(go);
    await waitFor(() => expect(send).toHaveBeenCalledWith('s1', 'INC-2026-1111', expect.any(Function),
      expect.objectContaining({ answer: { answers: { range: 'INC-2026-1111' }, reply_to: 'm2' } })));
  });

  it('shows an answered question as answered', async () => {
    vi.spyOn(api, 'getChatSessions').mockResolvedValue([{ id: 's1', title: 't', created_at: NOW, updated_at: NOW }] as never);
    vi.spyOn(api, 'getChatMessages').mockResolvedValue([
      assistantAnswer,
      { id: 'm3', session_id: 's1', role: 'user', content: 'INC-2026-2222', created_at: NOW, meta: { answers: { range: 'INC-2026-2222' }, reply_to: 'm2' } },
    ]);
    renderAt('/assistant/s1', <Route path="/assistant/:sessionId" element={<AssistantPage />} />);
    const q = await screen.findByRole('region', { name: 'Which incident should I contain?' });
    expect(within(q).queryByRole('button', { name: /Continue/ })).not.toBeInTheDocument();
    expect(within(q).getByText('INC-2026-2222')).toBeInTheDocument();
  });

  it('offers a calendar for a date-range question', async () => {
    vi.spyOn(api, 'getChatSessions').mockResolvedValue([{ id: 's1', title: 't', created_at: NOW, updated_at: NOW }] as never);
    vi.spyOn(api, 'getChatMessages').mockResolvedValue([{ ...assistantAnswer, blocks: [{ type: 'question', id: 'when', prompt: 'Which dates?', kind: 'date_range', options: [] }] }]);
    const send = vi.spyOn(api, 'streamChatMessage').mockResolvedValue(undefined);
    renderAt('/assistant/s1', <Route path="/assistant/:sessionId" element={<AssistantPage />} />);
    const q = await screen.findByRole('region', { name: 'Which dates?' });
    fireEvent.click(within(q).getByRole('button', { name: /Date range/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));
    fireEvent.click(within(q).getByRole('button', { name: /Continue/ }));
    await waitFor(() => expect(send).toHaveBeenCalled());
    const [, , , options] = send.mock.calls[0];
    expect((options!.answer!.answers.when as { from: string; to: string }).from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('streams the answer as it is written, then shows the saved message', async () => {
    vi.spyOn(api, 'getChatSessions').mockResolvedValue([{ id: 's1', title: 't', created_at: NOW, updated_at: NOW }] as never);
    let stored: ChatMessage[] = [];
    vi.spyOn(api, 'getChatMessages').mockImplementation(async () => stored);
    let emit: (e: ChatStreamEvent) => void = () => {};
    let finish: () => void = () => {};
    const stream = vi.spyOn(api, 'streamChatMessage').mockImplementation((_s, _c, onEvent) => {
      emit = onEvent;
      return new Promise<void>((resolve) => { finish = resolve; });
    });
    renderAt('/assistant/s1', <Route path="/assistant/:sessionId" element={<AssistantPage />} />);
    fireEvent.change(await screen.findByLabelText('Message the SOC Assistant'), { target: { value: 'Which incident first?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(stream).toHaveBeenCalled());

    act(() => emit({ type: 'status', stage: 'model', text: 'Writing the answer' }));
    expect(await screen.findByText(/Writing the answer/)).toBeInTheDocument();
    act(() => emit({ type: 'delta', text: 'Contain **INC-2026-4096** ' }));
    const live = await screen.findByRole('article', { name: 'Assistant answer (being written)' });
    expect(live).toHaveTextContent('Contain INC-2026-4096');
    act(() => emit({ type: 'delta', text: 'first: CRITICAL SQLi, 11 events.' }));
    expect(live).toHaveTextContent('first: CRITICAL SQLi, 11 events.');
    expect(screen.getByRole('button', { name: 'Stop the answer' })).toBeInTheDocument();

    const user: ChatMessage = { id: 'u1', session_id: 's1', role: 'user', content: 'Which incident first?', created_at: NOW };
    const done: ChatMessage = {
      id: 'a1', session_id: 's1', role: 'assistant', content: 'md', model: 'openai/x · cached', created_at: NOW, citations: [],
      meta: { cached: true, similarity: 0.95, cached_question: 'What should we contain first?', cached_at: Date.now() / 1000 - 120 },
      blocks: [
        { type: 'text', markdown: 'Contain **INC-2026-4096** first: CRITICAL SQLi, 11 events.' },
        { type: 'evidence', incident: 'INC-2026-4096', report_id: 'auto-INC-2026-4096', total: 11, detections: ['union select in query'],
          lines: [{ time: NOW, line: 'GET /api/products?id=1 UNION SELECT password', highlights: [[23, 35]] }] },
      ],
    };
    stored = [user, done];
    act(() => { emit({ type: 'start', user_message: user }); emit({ type: 'done', message: done }); finish(); });
    const saved = await screen.findByRole('article', { name: 'Assistant answer' });
    expect(within(saved).getByRole('region', { name: 'Evidence for INC-2026-4096' })).toHaveTextContent('UNION SELECT');
    expect(within(saved).getByText('UNION SELECT').tagName).toBe('MARK');
    expect(within(saved).getByRole('link', { name: /10 more log lines in the attack report/ })).toHaveAttribute('href', '/reports/auto-INC-2026-4096');
    expect(within(saved).getByText(/Saved answer to the same question \(2 min ago\)/)).toBeInTheDocument();
    expect(screen.queryByText(/needs an analyst's approval/)).not.toBeInTheDocument();
  });

  it('stops an answer and gives the question back', async () => {
    vi.spyOn(api, 'getChatSessions').mockResolvedValue([{ id: 's1', title: 't', created_at: NOW, updated_at: NOW }] as never);
    vi.spyOn(api, 'getChatMessages').mockResolvedValue([]);
    vi.spyOn(api, 'streamChatMessage').mockImplementation((_s, _c, _e, opts) => new Promise<void>((_r, reject) => {
      opts?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }));
    renderAt('/assistant/s1', <Route path="/assistant/:sessionId" element={<AssistantPage />} />);
    const box = await screen.findByLabelText('Message the SOC Assistant');
    fireEvent.change(box, { target: { value: 'Explain the latest incident' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Stop the answer' }));
    await waitFor(() => expect(box).toHaveValue('Explain the latest incident'));
    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
  });
});

describe('Markdown', () => {
  it('renders tables, bold and lists instead of raw symbols', () => {
    render(<MemoryRouter><Markdown text={'### Steps\n\n| A | B |\n|---|---|\n| **x** | y |\n\n- one\n- two'} /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Steps' })).toBeInTheDocument();
    expect(screen.getByRole('table')).toHaveTextContent('x');
    expect(screen.getByText('x').tagName).toBe('STRONG');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(document.body.textContent).not.toContain('|---|');
  });
});

// ------------------------------------------------------------------------------ email settings
const saved: EmailSettingsView = {
  configured: true, host: 'smtp.example.com', port: 587, security: 'STARTTLS', use_tls: true, username: 'soc', password_set: true, password_masked: '••••••••ss',
  from_email: 'soc@example.com', from_name: 'SENTRIX AI', recipients: ['ops@example.com'], alert_severities: ['CRITICAL', 'HIGH'], enabled: true,
  last_test_at: NOW, last_test_ok: true, updated_by: 'admin', updated_at: NOW,
};

describe('Email notification settings', () => {
  beforeEach(() => {
    vi.spyOn(api, 'getEmailPreview').mockResolvedValue({ subject: '[TLP:AMBER] [CRITICAL] SQL injection from 198.51.100[.]7', html: '<p>preview</p>', text: '' });
  });

  it('saves only after the test email is delivered', async () => {
    useAuthStore.setState({ user: { id: 'u1', username: 'admin', role: 'admin' } as never });
    vi.spyOn(api, 'getEmailSettings').mockResolvedValueOnce({ configured: false }).mockResolvedValue(saved);
    vi.spyOn(api, 'getEmailDeliveries').mockResolvedValue([]);
    const saveTest = vi.spyOn(api, 'saveAndTestEmailSettings')
      .mockResolvedValueOnce({ success: false, saved: false, error_kind: 'AUTHENTICATION', error: '535 bad credentials', hint: 'Use an app password.', settings: { configured: false } })
      .mockResolvedValueOnce({ success: true, saved: true, latency_ms: 40, sent_to: ['ops@example.com'], settings: saved });
    renderAt('/settings/email', <Route path="/settings/email" element={<EmailSettingsPage />} />);

    // the SMTP settings (host, port, TLS, username, password, from email, from name) plus the alert recipients
    const form = await screen.findByRole('form', { name: 'Email settings form' });
    expect(within(form).getByLabelText('Alert recipients')).toBeInTheDocument();
    expect(within(form).queryByRole('radiogroup')).not.toBeInTheDocument();
    expect(screen.getByLabelText('SMTP host')).toHaveValue('smtp.gmail.com');
    expect(screen.getByLabelText('SMTP port')).toHaveValue(587);
    expect(screen.getByRole('switch', { name: 'Use TLS' })).toHaveAttribute('aria-checked', 'true');
    expect(form).toHaveTextContent('EMAIL_SMTP_HOST');

    fireEvent.click(screen.getByRole('button', { name: 'Save & Test' }));
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument(); // validation before any request
    expect(saveTest).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('SMTP username'), { target: { value: 'soc@example.com' } });
    fireEvent.change(screen.getByLabelText('SMTP password'), { target: { value: 'app-pass' } });
    fireEvent.change(screen.getByLabelText('From email'), { target: { value: 'soc@example.com' } });
    // recipients: typing a comma turns the address into a chip; each address picks its priorities
    const to = screen.getByLabelText('Alert recipients');
    fireEvent.change(to, { target: { value: 'lead@example.com,' } });
    fireEvent.change(to, { target: { value: 'oncall@example.com' } });
    fireEvent.keyDown(to, { key: 'Enter' });
    expect(within(screen.getByRole('list', { name: 'Recipients' })).getAllByRole('listitem').map((li) => li.textContent))
      .toEqual(['llead@example.com', 'ooncall@example.com']);
    fireEvent.click(screen.getByRole('checkbox', { name: 'lead@example.com receives MEDIUM alerts' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'lead@example.com receives LOW alerts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save & Test' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was saved');
    expect(saveTest.mock.calls[0][0]).toEqual({ host: 'smtp.gmail.com', port: 587, use_tls: true, username: 'soc@example.com',
      password: 'app-pass', from_email: 'soc@example.com', from_name: 'SENTRIX AI',
      recipients: ['lead@example.com', 'oncall@example.com'],
      recipient_severities: { 'lead@example.com': ['CRITICAL', 'HIGH'], 'oncall@example.com': ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] } });

    fireEvent.click(screen.getByRole('button', { name: 'Save & Test' }));
    expect(await screen.findByText('Test email sent. Settings saved.')).toBeInTheDocument();
    const current = await screen.findByRole('region', { name: 'Current email settings' });
    expect(current).toHaveTextContent('smtp.example.com');
    expect(current).toHaveTextContent('Yes (STARTTLS)');
  });

  it('shows saved settings with the password masked, and edits keep it unless retyped', async () => {
    useAuthStore.setState({ user: { id: 'u1', username: 'admin', role: 'admin' } as never });
    vi.spyOn(api, 'getEmailSettings').mockResolvedValue(saved);
    vi.spyOn(api, 'getEmailDeliveries').mockResolvedValue([]);
    const saveTest = vi.spyOn(api, 'saveAndTestEmailSettings').mockResolvedValue({ success: true, saved: true, sent_to: ['ops@example.com'], settings: saved });
    renderAt('/settings/email', <Route path="/settings/email" element={<EmailSettingsPage />} />);
    const current = await screen.findByRole('region', { name: 'Current email settings' });
    expect(current).toHaveTextContent('••••••••ss (encrypted)');
    expect(screen.getByRole('list', { name: 'Rules in effect' })).toHaveTextContent('CRITICAL incidents: email immediately');
    expect(current).not.toHaveTextContent('app-pass');
    fireEvent.click(within(current).getByRole('button', { name: /Edit/ }));
    expect(screen.getByLabelText('SMTP password')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('SMTP port'), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('switch', { name: 'Use TLS' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save & Test' }));
    await waitFor(() => expect(saveTest).toHaveBeenCalledWith(expect.objectContaining({ password: null, use_tls: false, port: 25 })));
  });

  it('edits the saved recipients as chips with per-priority routing', async () => {
    useAuthStore.setState({ user: { id: 'u1', username: 'admin', role: 'admin' } as never });
    const view = { ...saved, recipients: ['ops@example.com'], recipient_severities: { 'ops@example.com': ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] } } as EmailSettingsView;
    vi.spyOn(api, 'getEmailSettings').mockResolvedValue(view);
    vi.spyOn(api, 'getEmailDeliveries').mockResolvedValue([]);
    const saveRecipients = vi.spyOn(api, 'saveEmailRecipients').mockImplementation(async (recipients, sev) => ({ ...view, recipients, recipient_severities: sev }));
    renderAt('/settings/email', <Route path="/settings/email" element={<EmailSettingsPage />} />);
    const card = await screen.findByRole('region', { name: 'Alert recipients' });
    const save = within(card).getByRole('button', { name: /Save recipients/ });
    expect(save).toBeDisabled();

    // paste several, one invalid; remove it; backspace removes the last chip
    const input = within(card).getByLabelText('Alert recipients');
    fireEvent.paste(input, { clipboardData: { getData: () => 'ciso@example.com; bad-address, ciso@example.com' } });
    expect(within(card).getByText('Not a valid email address: bad-address')).toBeInTheDocument();
    expect(save).toBeDisabled();
    fireEvent.click(within(card).getByRole('button', { name: 'Remove bad-address' }));
    fireEvent.change(input, { target: { value: 'temp@example.com,' } });
    fireEvent.keyDown(input, { key: 'Backspace' });
    expect(within(card).getAllByRole('listitem')).toHaveLength(2);

    // the CISO only gets CRITICAL; clear LOW for everyone from the column header
    for (const sev of ['HIGH', 'MEDIUM']) fireEvent.click(within(card).getByRole('checkbox', { name: `ciso@example.com receives ${sev} alerts` }));
    fireEvent.click(within(card).getByRole('button', { name: 'Clear LOW for every recipient' }));
    expect(within(card).getByRole('note')).toHaveTextContent('Nobody receives LOW alerts');
    fireEvent.click(save);
    await waitFor(() => expect(saveRecipients).toHaveBeenCalledWith(['ops@example.com', 'ciso@example.com'],
      { 'ops@example.com': ['CRITICAL', 'HIGH', 'MEDIUM'], 'ciso@example.com': ['CRITICAL'] }));
  });

  it('is for administrators only', async () => {
    useAuthStore.setState({ user: { id: 'u2', username: 'ana', role: 'analyst' } as never });
    const get = vi.spyOn(api, 'getEmailSettings');
    renderAt('/settings/email', <Route path="/settings/email" element={<EmailSettingsPage />} />);
    expect(await screen.findByText(/Only administrators/)).toBeInTheDocument();
    expect(get).not.toHaveBeenCalled();
  });
});

// ------------------------------------------------------------------------------ reports
describe('Attack reports', () => {
  it('filters by search, threat, severity and page', async () => {
    const list = vi.spyOn(api, 'getReports').mockResolvedValue({
      items: [{ id: 'auto-INC-2026-1111', title: 'Attack report', report_type: 'ATTACK_REPORT', incident_id: 'INC-2026-1111', source: 'AUTO',
        severity: 'CRITICAL', status: 'NEW', threat_key: 'SQL_INJECTION', threat_name: 'SQL injection', source_ips: ['198.51.100.7'],
        event_count: 12, first_seen: NOW, last_seen: NOW, created_at: NOW, summary: 'CRITICAL SQL injection activity', status_codes: { '401': 10, '500': 2 } }],
      total: 45, page: 1, page_size: 20, pages: 3,
    });
    vi.spyOn(api, 'getReportThreats').mockResolvedValue([{ key: 'SQL_INJECTION', name: 'SQL injection', reports: 4 }]);
    renderAt('/reports', <Route path="/reports" element={<ReportsPage />} />);
    const table = await screen.findByRole('table', { name: 'Attack reports' });
    expect(table).toHaveTextContent('198.51.100.7');
    expect(table).toHaveTextContent('401×10');
    expect(screen.getByText('1–20 of 45')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Threat'), { target: { value: 'SQL_INJECTION' } });
    fireEvent.click(screen.getByRole('button', { name: 'CRITICAL' }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ threat: 'SQL_INJECTION', severity: ['CRITICAL'], page: 1 })));
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));
    fireEvent.click(screen.getByRole('button', { name: /Attack date range/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Last 30 days' }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ from: expect.stringMatching(/T00:00:00Z$/), to: expect.stringMatching(/T23:59:59Z$/), page: 1 })));
  });

  it('shows the attack details with highlighted log lines and status codes', async () => {
    const report: Report = {
      id: 'auto-INC-2026-1111', title: 'Attack report: SQL injection from 198.51.100.7', report_type: 'ATTACK_REPORT', incident_id: 'INC-2026-1111',
      markdown_content: '# x', created_at: NOW, source: 'AUTO', severity: 'CRITICAL', status: 'NEW',
      data_json: {
        generator: 'sentrix-report-v2', generated_at: NOW, summary: 'CRITICAL SQL injection activity from 198.51.100.7.',
        incident: {}, threat: { key: 'SQL_INJECTION', name: 'SQL injection' },
        window: { first_seen: NOW, last_seen: NOW, duration_seconds: 270, bucket_seconds: 60 },
        counts: { events: 6, sources: 1, targets: 1, detections: 1, errors: 6 },
        sources: [{ ip: '198.51.100.7', events: 6, first_seen: NOW, last_seen: NOW, status_codes: { '401': 6 } }],
        targets: [{ target: '10.0.3.50:443', events: 6 }], status_codes: { '401': 6 }, timeline: [],
        detections: [{ name: 'union select in query', kind: 'SIGNATURE', hits: 6, confidence: 0.9 }],
        logs: [{ id: 'e1', time: NOW, source_ip: '198.51.100.7', destination: '10.0.3.50', port: 443, method: 'GET', path: '/api', status: 401,
          event_type: 'WEB_EXPLOIT', severity: 'HIGH', line: "GET /api?id=1' UNION SELECT 401", matched: ['union select in query'], highlights: [[15, 27]] }],
        recommendations: [{ phase: 'containment', description: 'Block the source' }],
      },
    };
    vi.spyOn(api, 'getReport').mockResolvedValue(report);
    renderAt('/reports/auto-INC-2026-1111', <Route path="/reports/:reportId" element={<ReportDetailPage />} />);
    expect(await screen.findByText('CRITICAL SQL injection activity from 198.51.100.7.')).toBeInTheDocument();
    const logs = screen.getByRole('table', { name: 'Log lines' });
    expect(within(logs).getByText('UNION SELECT').tagName).toBe('MARK');
    expect(screen.getByRole('region', { name: 'HTTP status codes' })).toHaveTextContent('401');
    expect(screen.getByRole('link', { name: /INC-2026-1111/ })).toHaveAttribute('href', '/incidents/INC-2026-1111');
  });
});
