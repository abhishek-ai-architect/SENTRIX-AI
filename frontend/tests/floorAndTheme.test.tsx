import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { PipelineStep, ThreatPipelineRun, NotificationActivity } from '@/types';
import type { SocSnapshot } from '@/features/agentfloor/engine/world';
import { pipelineStages, runDuration } from '@/features/agentfloor/stepper';
import { nowState } from '@/features/agentfloor/ui/NowCard';
import { emailStatus } from '@/features/agentfloor/ui/DetectedPanel';
import { resolveTheme, useUiStore } from '@/stores/uiStore';
import { useAuthStore } from '@/stores/authStore';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { api } from '@/services/api/apiClient';

const T0 = Date.parse('2026-12-23T10:00:00Z');
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const step = (s: number, stage: string, status: string, message = stage): PipelineStep => ({ stage, status, message, threat: null, at: at(s) });
const run = (over: Partial<ThreatPipelineRun>): ThreatPipelineRun => ({
  id: 'r', document_id: 'd', document_title: 'Doc', threat_id: null, threat_key: null,
  trigger: 'TRAINING', status: 'RUNNING', stage: 'DETECT', summary: {}, created_at: at(0), updated_at: at(10), steps: [],
  ...over,
} as ThreatPipelineRun);
const states = (r: ThreatPipelineRun | null) => pipelineStages(r).map((s) => `${s.label}:${s.state}`);

describe('pipeline stepper', () => {
  it('shows every step as not started before any training', () => {
    expect(states(null)).toEqual(['Read:todo', 'Learn:todo', 'Detect:todo', 'Simulate:todo', 'Approve:todo', 'Ready:todo']);
  });

  it('marks the running step active and the earlier ones done', () => {
    const r = run({ steps: [step(1, 'DISCOVER', 'done'), step(5, 'DETECT', 'running')] });
    expect(states(r)).toEqual(['Read:done', 'Learn:done', 'Detect:active', 'Simulate:todo', 'Approve:todo', 'Ready:todo']);
  });

  it('waits for the administrator, then reaches Ready once approved', () => {
    const steps = [step(1, 'DISCOVER', 'done'), step(3, 'DETECT', 'done'), step(6, 'VERIFY', 'done'), step(7, 'AWAITING_APPROVAL', 'waiting')];
    expect(states(run({ status: 'AWAITING_APPROVAL', steps })).slice(3)).toEqual(['Simulate:done', 'Approve:waiting', 'Ready:todo']);
    const approved = [...steps, step(900, 'APPROVAL', 'done', 'v1 approved by admin')];
    expect(states(run({ status: 'DONE', steps: approved })).slice(4)).toEqual(['Approve:done', 'Ready:done']);
    // the approval wait is not pipeline time
    expect(runDuration(run({ status: 'DONE', steps: approved }))).toBe('7 s');
  });

  it('shows the failing step and skips the learning steps of a rebuild', () => {
    const failed = run({ status: 'FAILED', steps: [step(1, 'DISCOVER', 'done'), step(4, 'VERIFY', 'failed')] });
    expect(states(failed)[3]).toBe('Simulate:failed');
    const rebuild = run({ trigger: 'REBUILD', steps: [step(1, 'EMULATE', 'running')] });
    expect(states(rebuild).slice(0, 4)).toEqual(['Read:skipped', 'Learn:skipped', 'Detect:skipped', 'Simulate:active']);
  });
});

describe('Now card', () => {
  const soc = (over: Partial<SocSnapshot>): SocSnapshot => ({ context: 'idle', streaming: false, alert: null, attack: null, standupSpeaker: null, dispatch: null, ...over } as SocSnapshot);
  const base = { soc: null, beat: null, mode: 'rest' as const, running: false, waitingForDoc: false, pending: [], ready: 0 };

  it('puts an alert ahead of training and approvals', () => {
    const now = nowState({
      ...base, running: true, pending: [{ key: 'X', name: 'X' }],
      soc: soc({ alert: { name: 'SQL Injection', ip: '203.0.113.9', count: 20, confidence: 0.9, simulated: true, at: 1 } as SocSnapshot['alert'] }),
    });
    expect(now.title).toBe('SQL Injection detected');
    expect(now.text).toContain('20 requests from 203.0.113.9');
  });

  it('asks the administrator to approve when nothing else is happening', () => {
    expect(nowState({ ...base, pending: [{ key: 'L', name: 'LDAP Injection' }] }).title).toBe('Approve the LDAP Injection simulation');
    expect(nowState({ ...base, pending: [{ key: 'A', name: 'A' }, { key: 'B', name: 'B' }] }).title).toBe('2 simulations need your approval');
  });

  it('says how many threats are ready when idle, and waits for a worker after an upload', () => {
    expect(nowState({ ...base, ready: 3 }).title).toBe('3 threats ready to simulate');
    expect(nowState({ ...base }).title).toBe('Nothing learned yet');
    expect(nowState({ ...base, waitingForDoc: true }).title).toBe('Waiting for a training worker');
  });
});

describe('alert email status', () => {
  const activity = (deliveries: { incident_id: string; status: string }[], enabled = true) =>
    ({ email: { enabled }, deliveries } as unknown as NotificationActivity);
  it('reads the delivery log for the incident', () => {
    expect(emailStatus('i1', activity([{ incident_id: 'i1', status: 'SENT' }])).label).toBe('Emailed');
    expect(emailStatus('i1', activity([{ incident_id: 'i1', status: 'FAILED' }])).label).toBe('Email failed');
    expect(emailStatus('i1', activity([{ incident_id: 'i1', status: 'SKIPPED' }])).label).toBe('No recipient');
    expect(emailStatus('i2', activity([{ incident_id: 'i1', status: 'SENT' }])).label).toBe('Not emailed');
    expect(emailStatus('i1', activity([], false)).label).toBe('Email off');
  });
});

describe('theme', () => {
  beforeEach(() => {
    localStorage.clear();
    useAuthStore.setState({ user: null } as never);
    void useUiStore.getState().setTheme('system', { save: false });
  });
  afterEach(() => vi.restoreAllMocks());

  it('follows the system by default', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(useUiStore.getState().theme).toBe('system');
  });

  it('applies the choice to the page and saves it on the account', async () => {
    useAuthStore.setState({ user: { id: 'u1', username: 'admin', role: 'admin', theme: 'system' } as never });
    const save = vi.spyOn(api, 'updatePreferences').mockResolvedValue({ id: 'u1', username: 'admin', role: 'admin', theme: 'light' } as never);
    render(<ThemeToggle />);
    fireEvent.click(screen.getByRole('button', { name: 'Theme: System' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Light/ }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ theme: 'light' }));
    expect(document.documentElement.classList.contains('light')).toBe(true);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(localStorage.getItem('sentrix_theme')).toBe('light');
    expect(useAuthStore.getState().user?.theme).toBe('light');
    expect(screen.getByRole('button', { name: 'Theme: Light' })).toBeInTheDocument();
  });

  it('takes the theme saved on the account when the user signs in', async () => {
    const save = vi.spyOn(api, 'updatePreferences');
    useAuthStore.setState({ user: { id: 'u1', username: 'admin', role: 'admin', theme: 'dark' } as never });
    await waitFor(() => expect(useUiStore.getState().theme).toBe('dark'));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });
});
