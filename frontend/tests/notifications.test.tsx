import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { api } from '../src/services/api/apiClient';
import { useAuthStore } from '../src/stores/authStore';
import { useNotificationStore } from '../src/stores/notificationStore';
import { EmailSettingsPage } from '../src/features/settings/EmailSettingsPage';
import { DEFAULT_RULES, describeRules } from '../src/features/settings/NotificationRulesCard';
import { dispatchPlan, reportLines, type DispatchInfo } from '../src/features/agentfloor/soc';
import { newDispatches } from '../src/features/agentfloor/ui/useDispatchFeed';
import type { EmailSettingsView, NotificationActivity } from '../src/types';
import type { Task } from '../src/features/agentfloor/planner';

const NOW = new Date().toISOString();
const view: EmailSettingsView = {
  configured: true, host: 'smtp.example.com', port: 587, security: 'STARTTLS', username: 'soc', password_set: true, password_masked: '••••ss',
  from_email: 'soc@example.com', from_name: 'SENTRIX AI', recipients: ['ops@example.com'], enabled: true, last_test_at: NOW, last_test_ok: true,
  rules: DEFAULT_RULES, rules_summary: describeRules(DEFAULT_RULES),
};

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter><EmailSettingsPage /></MemoryRouter></QueryClientProvider>);
}

afterEach(() => {
  vi.restoreAllMocks();
  useNotificationStore.setState({ notifications: [] } as never);
});

describe('Notification rules', () => {
  it('describes the default tiers in words', () => {
    expect(describeRules(DEFAULT_RULES)).toEqual([
      'CRITICAL incidents: email immediately',
      'HIGH incidents: email immediately',
      'MEDIUM incidents: email after 5 detections within 1 hour',
      'CRITICAL incidents are always emailed, whatever the threat rules say',
    ]);
  });

  it('edits severity and threat rules and saves them without an SMTP test', async () => {
    useAuthStore.setState({ user: { id: 'u1', username: 'admin', role: 'admin' } as never });
    vi.spyOn(api, 'getEmailSettings').mockResolvedValue(view);
    vi.spyOn(api, 'getEmailDeliveries').mockResolvedValue([]);
    vi.spyOn(api, 'getEmailPreview').mockResolvedValue({ subject: 's', html: '<p></p>', text: '' });
    vi.spyOn(api, 'getThreats').mockResolvedValue([{ key: 'XSS', name: 'Cross-site scripting', severity: 'HIGH' }] as never);
    const smtp = vi.spyOn(api, 'saveAndTestEmailSettings');
    const save = vi.spyOn(api, 'saveNotificationRules').mockResolvedValue(view);
    renderPage();

    const card = await screen.findByRole('region', { name: 'Notification rules' });
    fireEvent.click(within(card).getByRole('button', { name: /Edit rules/ }));
    // CRITICAL is locked to "immediately" while "always email CRITICAL" is on
    expect(within(card).queryByRole('radiogroup', { name: 'CRITICAL rule' })).not.toBeInTheDocument();
    fireEvent.click(within(within(card).getByRole('radiogroup', { name: 'HIGH rule' })).getByRole('radio', { name: 'After repeats' }));
    fireEvent.change(within(card).getByLabelText('HIGH detections'), { target: { value: '4' } });
    fireEvent.change(within(card).getByLabelText('HIGH window'), { target: { value: '120' } });
    fireEvent.click(within(within(card).getByRole('radiogroup', { name: 'LOW rule' })).getByRole('radio', { name: 'Immediately' }));

    await waitFor(() => expect(within(card).getByRole('option', { name: 'Cross-site scripting (HIGH)' })).toBeInTheDocument());
    fireEvent.change(within(card).getByLabelText('Threat to add'), { target: { value: 'XSS' } });
    fireEvent.click(within(card).getByRole('button', { name: /Add threat rule/ }));
    fireEvent.click(within(within(card).getByRole('radiogroup', { name: 'Cross-site scripting rule' })).getByRole('radio', { name: "Don't email" }));
    expect(card).toHaveTextContent('HIGH incidents: email after 4 detections within 2 hours');
    expect(card).toHaveTextContent("Cross-site scripting: don't email");

    fireEvent.click(within(card).getByRole('button', { name: 'Save rules' }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0]).toMatchObject({
      severity: { HIGH: { mode: 'REPEATED', count: 4, window_minutes: 120 }, LOW: { mode: 'IMMEDIATE' }, CRITICAL: { mode: 'IMMEDIATE' } },
      threats: [{ key: 'XSS', name: 'Cross-site scripting', mode: 'OFF' }],
      critical_always: true,
    });
    expect(smtp).not.toHaveBeenCalled();
  });

  it('previews the email in a sandboxed frame per type and severity', async () => {
    useAuthStore.setState({ user: { id: 'u1', username: 'admin', role: 'admin' } as never });
    vi.spyOn(api, 'getEmailSettings').mockResolvedValue({ configured: false });
    const preview = vi.spyOn(api, 'getEmailPreview').mockImplementation(async (kind, sev) => ({ subject: `[TLP:AMBER] [${sev}] ${kind}`, html: '<p>mail</p>', text: '' }));
    renderPage();
    const card = await screen.findByRole('region', { name: 'Email preview' });
    expect(await within(card).findByText('[TLP:AMBER] [CRITICAL] INCIDENT_ALERT')).toBeInTheDocument();
    const frame = within(card).getByTitle('Alert email preview');
    expect(frame).toHaveAttribute('sandbox', '');
    fireEvent.click(within(card).getByRole('radio', { name: 'Repeated activity' }));
    fireEvent.click(within(card).getByRole('radio', { name: /MEDIUM/ }));
    await waitFor(() => expect(preview).toHaveBeenLastCalledWith('REPEAT_ALERT', 'MEDIUM'));
    fireEvent.click(within(card).getByRole('radio', { name: 'Phone' }));
    expect(within(card).getByTitle('Alert email preview')).toHaveStyle({ width: '390px' });
  });
});

// ------------------------------------------------------------------------------ Agent Floor
const activity = (over: Partial<NotificationActivity> = {}): NotificationActivity => ({
  email: { configured: true, enabled: true },
  deliveries: [],
  reports: [],
  ...over,
});
const delivery = (id: string, status: string, at: string) => ({
  id, kind: 'INCIDENT_ALERT', incident_id: `INC-${id}`, severity: 'CRITICAL', status, threat_name: 'SQL injection', recipients: 3, rule: 'r', at,
});

describe('Agent Floor email dispatches', () => {
  it('acts out each new email once, in order, and only files reports while email is off', () => {
    const seen = new Set<string>();
    expect(newDispatches(activity({ deliveries: [delivery('a', 'SENT', '2026-12-15T10:00:00Z')] }), seen)).toHaveLength(1);
    const next = newDispatches(activity({
      deliveries: [delivery('c', 'FAILED', '2026-12-15T10:02:00Z'), delivery('b', 'SENT', '2026-12-15T10:01:00Z'), delivery('a', 'SENT', '2026-12-15T10:00:00Z')],
      reports: [{ id: 'auto-INC-x', incident_id: 'INC-x', severity: 'CRITICAL', threat_name: 'XSS', source_ips: ['203.0.113.9'], event_count: 2, at: NOW }],
    }), seen);
    expect(next.map((d) => [d.incident, d.outcome])).toEqual([['INC-b', 'SENT'], ['INC-c', 'FAILED']]);
    // a retried email that is delivered later plays again (new status), reports never while email is on
    expect(newDispatches(activity({ deliveries: [delivery('c', 'SENT', '2026-12-15T10:03:00Z')] }), seen).map((d) => d.outcome)).toEqual(['SENT']);
    const off = newDispatches(activity({ email: { configured: false, enabled: false }, reports: [{ id: 'auto-INC-y', incident_id: 'INC-y', severity: 'HIGH', threat_name: 'XSS', source_ips: ['203.0.113.9'], event_count: 2, at: NOW }] }), seen);
    expect(off).toMatchObject([{ kind: 'REPORT', outcome: 'FILED', source: '203.0.113.9' }]);
  });

  const base: DispatchInfo = { id: 'd1', kind: 'INCIDENT_ALERT', severity: 'CRITICAL', threat: 'SQL injection', incident: 'INC-1', outcome: 'SENT', recipients: 3, source: '198.51.100.7' };
  const effects = (tasks: Task[]) => tasks.filter((t) => t.kind === 'effect').map((t) => (t as Extract<Task, { kind: 'effect' }>).effect);

  it('the Threat Analyst writes the report, the Judge reviews it and posts it at the outbox', () => {
    const plan = dispatchPlan(base);
    const a = plan.tasks.analyst!;
    const j = plan.tasks.judge!;
    const screens = effects(a).filter((e) => e.type === 'screen');
    expect(screens[0]).toMatchObject({ screen: 'analyst', content: { mode: 'report', severity: 'CRITICAL', footer: 'Writing the attack report…' } });
    expect(a).toContainEqual({ kind: 'signal', name: 'dispatch:d1:ready' });
    expect(j[0]).toEqual({ kind: 'await', name: 'dispatch:d1:ready', timeout: 25 });
    expect(j).toContainEqual(expect.objectContaining({ kind: 'act', activity: 'stamp' }));
    expect(j).toContainEqual({ kind: 'hold', prop: 'envelope' });
    expect(j).toContainEqual(expect.objectContaining({ kind: 'goto', spot: 'outbox', hurry: true }));
    expect(effects(j)).toContainEqual({ type: 'mail', severity: 'CRITICAL', outcome: 'sent' });
    expect(effects(j).at(-1)).toMatchObject({ screen: 'judge', content: { done: true, footer: '✓ Emailed to 3 recipients · TLP:AMBER' } });
    expect(reportLines(base)[1]).toBe('Bottom line: CRITICAL SQL injection from 198.51.100[.]7');
  });

  it('shows a bounce when the mail server refuses, and files the report when email is off', () => {
    const failed = dispatchPlan({ ...base, outcome: 'FAILED', errorKind: 'AUTHENTICATION' });
    expect(effects(failed.tasks.judge!)).toContainEqual({ type: 'mail', severity: 'CRITICAL', outcome: 'failed' });
    expect(failed.tasks.judge!.some((t) => t.kind === 'act' && t.activity === 'frustrated')).toBe(true);
    const filed = dispatchPlan({ ...base, kind: 'REPORT', outcome: 'FILED', severity: 'HIGH' });
    expect([...effects(filed.tasks.analyst!), ...effects(filed.tasks.judge!)].some((e) => e.type === 'mail')).toBe(false);
    expect(filed.tasks.analyst).toContainEqual(expect.objectContaining({ kind: 'goto', spot: 'bookshelf' }));
    expect(filed.label).toBe('Filing the HIGH attack report');
  });
});
