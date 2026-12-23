import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import {
  CINE_STEPS,
  IDLE,
  SHOTS,
  TIMING,
  cineCaption,
  cineDetail,
  cineEvent,
  cineTick,
  cineTracker,
  ease,
  held,
  moveSeconds,
  shotFor,
  trainingShot,
  trainingTracker,
  type CineEvent,
  type CineState,
} from '@/features/agentfloor/cinema';
import { dispatchPlan, paced, type DispatchInfo } from '@/features/agentfloor/soc';
import { recentIncidents, recentlyLearned } from '@/features/agentfloor/standupFacts';
import { AgentFloorPage as AgentFloorPageLazy } from '@/features/agentfloor/AgentFloorPage';
import { api } from '@/services/api/apiClient';
import type { Incident, NotificationActivity, ThreatSummary } from '@/types';

/**
 * Feed events at given times and tick every 0.1 s, like the world does. The camera "arrives" on each
 * new shot `travel` seconds after the step starts (pass null to never arrive). Returns the steps
 * visited in order, when each started, and the final state.
 */
function play(script: [number, CineEvent][], until: number, travel: number | null = 2): { steps: string[]; starts: Record<string, number>; state: CineState } {
  let s = IDLE;
  const steps: string[] = [];
  const starts: Record<string, number> = {};
  const queue = [...script];
  for (let t = 0; t <= until; t = Math.round((t + 0.1) * 10) / 10) {
    while (queue.length && queue[0][0] <= t) s = cineEvent(s, queue.shift()![1], t);
    if (travel !== null && s.step && s.arrivedAt === null && t - s.since >= travel) s = cineEvent(s, { type: 'arrived' }, t);
    s = cineTick(s, t);
    const name = s.step ?? 'idle';
    if (steps[steps.length - 1] !== name) {
      steps.push(name);
      starts[name] = t;
    }
  }
  return { steps, starts, state: s };
}

const attack: CineEvent = { type: 'attack', threat: 'SQL Injection', key: 'SQLI' };
const alert: CineEvent = { type: 'alert', threat: 'SQL Injection', ip: '198.51.100.7', count: 4, confidence: 0.92 };
const sent: CineEvent = { type: 'dispatch', outcome: 'SENT', severity: 'HIGH', incident: 'INC-2026-0101', recipients: 2 };

describe('attack cinematography', () => {
  it('films every step from the hacker to the alert email, then hands the camera back', () => {
    const { steps, state } = play([[0, attack], [3, alert], [8, sent], [50, { type: 'reportReady' }], [62, { type: 'stamped' }], [72, { type: 'mailed' }]], 120);
    expect(steps).toEqual([...CINE_STEPS, 'idle']);
    expect(state.step).toBeNull();
  });

  it('holds each shot from the moment the camera arrives, however long the move took', () => {
    const quick = play([[0, attack], [1, alert]], 40, 1);
    const slow = play([[0, attack], [1, alert]], 40, 3.5);
    // the attack shot is on screen for TIMING.attack seconds after arrival in both cases
    expect(quick.starts.logs).toBeCloseTo(1 + TIMING.attack, 1);
    expect(slow.starts.logs).toBeCloseTo(3.5 + TIMING.attack, 1);
    expect(held({ ...IDLE, step: 'logs', since: 10, arrivedAt: 12 }, 15)).toBe(3);
    // no arrival reported: holds count from `travel` seconds after the step started
    expect(held({ ...IDLE, step: 'logs', since: 10 }, 15)).toBeCloseTo(5 - TIMING.travel);
  });

  it('waits for the real events: the report before the review, the stamp before the email', () => {
    const { starts } = play([[0, attack], [3, alert], [8, sent], [55, { type: 'reportReady' }], [75, { type: 'stamped' }], [80, { type: 'mailed' }]], 120);
    expect(starts.review).toBeGreaterThanOrEqual(55);
    expect(starts.email).toBeGreaterThanOrEqual(75);
    expect(starts.wrap).toBeGreaterThanOrEqual(80 + TIMING.emailAfterMail);
  });

  it('gives up instead of stranding the camera when nothing is detected or no email is due', () => {
    const undetected = play([[0, attack]], 60);
    expect(undetected.steps).toEqual(['attack', 'logs', 'wrap', 'idle']);
    let s = cineEvent(cineEvent(IDLE, attack, 0), { type: 'alert', threat: 'x', ip: '1.2.3.4' }, 1);
    s = { ...s, step: 'wrap', ending: 'undetected' };
    expect(cineCaption(s)).toContain('not detected');
    const noEmail = play([[0, attack], [2, alert]], 120);
    expect(noEmail.steps).toEqual(['attack', 'logs', 'detect', 'alert', 'triage', 'wrap', 'idle']);
  });

  it('films a filed report without the Judge review when email is off', () => {
    const { steps } = play([[0, attack], [2, alert], [5, { type: 'dispatch', outcome: 'FILED', severity: 'HIGH' }], [45, { type: 'reportReady' }], [46, { type: 'mailed' }]], 120);
    expect(steps).toEqual(['attack', 'logs', 'detect', 'alert', 'triage', 'report', 'email', 'wrap', 'idle']);
    expect(shotFor({ ...IDLE, step: 'email', dispatch: { outcome: 'FILED', severity: 'HIGH' } })).toMatchObject({ kind: 'track', agent: 'analyst' });
    expect(shotFor({ ...IDLE, step: 'email', dispatch: { outcome: 'SENT', severity: 'HIGH' } })).toBe(SHOTS.outbox);
  });

  it('ignores new attacks mid-sequence (live mode) and stops on demand', () => {
    let s = cineEvent(IDLE, attack, 0);
    s = cineEvent(s, { type: 'attack', threat: 'Other' }, 1);
    expect(s.threat).toBe('SQL Injection');
    expect(cineEvent(s, { type: 'stop' }, 2)).toEqual(IDLE);
  });

  it('frames the screen that shows each step', () => {
    expect(shotFor({ ...IDLE, step: 'attack' })).toBe(SHOTS.redteam);
    expect(shotFor({ ...IDLE, step: 'logs' })).toBe(SHOTS.serverLog);
    expect(shotFor({ ...IDLE, step: 'detect' })).toBe(SHOTS.detection);
    expect(shotFor({ ...IDLE, step: 'report' })).toBe(SHOTS.analyst);
    expect(shotFor({ ...IDLE, step: 'review' })).toBe(SHOTS.judge);
    expect(shotFor({ ...IDLE, step: 'triage' })).toMatchObject({ kind: 'track', agent: 'analyst' });
    expect(shotFor(IDLE)).toBeNull();
  });

  it('labels what is happening and what the shot shows, with live data', () => {
    const live = { requests: 6, flagged: 4, last: 'GET /search?q=1 → 500 from 198.51.100.7' };
    let s = cineEvent(IDLE, attack, 0);
    expect(cineDetail(s, live)).toContain('sentrix-lab emulate SQLI');
    s = { ...s, step: 'logs' };
    expect(cineDetail(s, live)).toBe('Server access log: 6 attack requests · 4 flagged · last GET /search?q=1 → 500 from 198.51.100.7');
    s = cineEvent(s, alert, 6);
    s = { ...s, step: 'detect' };
    expect(cineDetail(s, live)).toContain('THREAT DETECTED · SQL Injection · 4 matching records · confidence 92% · source 198.51.100.7');
    s = cineEvent({ ...s, step: 'triage' }, sent, 10);
    expect(cineDetail(s, live)).toContain('HIGH incident INC-2026-0101 opened');
    s = { ...s, step: 'review' };
    expect(cineCaption(s)).toBe('The Judge reviews the report before it goes out');
    s = cineEvent(s, { type: 'stamped' }, 20);
    expect(cineCaption(s)).toBe('The Judge approves the report');
    s = cineEvent({ ...s, step: 'email' }, { type: 'mailed' }, 25);
    expect(cineDetail(s, live)).toBe('Outbox: sent to 2 recipients · TLP:AMBER');
    s = { ...s, step: 'wrap', ending: 'done' };
    expect(cineDetail(s, live)).toBe('SQL Injection from 198.51.100.7: detected 6 s after launch → HIGH incident INC-2026-0101 → emailed to 2 recipients');
  });

  it('tracks every step: done, current, still to come', () => {
    const t = cineTracker({ ...IDLE, step: 'report' });
    expect(t).toHaveLength(CINE_STEPS.length);
    expect(t.filter((x) => x.state === 'done').map((x) => x.key)).toEqual(['attack', 'logs', 'detect', 'alert', 'triage']);
    expect(t.find((x) => x.state === 'current')).toMatchObject({ key: 'report', label: 'Report' });
  });

  it('follows training runs beat by beat', () => {
    expect(trainingShot({ kind: 'discover_done', agent: 'analyst', data: {} })).toBe(SHOTS.board);
    expect(trainingShot({ kind: 'refine_start', agent: 'detection', data: {} })).toBe(SHOTS.detection);
    expect(trainingShot({ kind: 'emulate_start', agent: 'engineer', data: {} })).toBe(SHOTS.engineer);
    expect(trainingShot({ kind: 'verify_pass', agent: 'judge', data: {} })).toBe(SHOTS.judge);
    expect(trainingShot({ kind: 'awaiting', agent: 'judge', data: {} })).toBe(SHOTS.approval);
    const t = trainingTracker('emulate_start');
    expect(t.find((x) => x.state === 'current')?.label).toBe('Emulation');
    expect(t.filter((x) => x.state === 'done').map((x) => x.label)).toEqual(['Read', 'Threats', 'Detections']);
    // a late "Read" beat (knowledge graph saved) after threats were found keeps Threats done
    const late = trainingTracker('read', 1);
    expect(late.find((x) => x.state === 'current')?.label).toBe('Read');
    expect(late.find((x) => x.key === 'discover')?.state).toBe('done');
  });

  it('moves softly: eased, and longer across the office than for a short hop', () => {
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.25)).toBeLessThan(0.25);
    expect(ease(0.75)).toBeGreaterThan(0.75);
    expect(moveSeconds(1)).toBeLessThan(moveSeconds(12));
    expect(moveSeconds(100)).toBeLessThanOrEqual(3.8);
  });
});

describe('filmed office routines', () => {
  const d: DispatchInfo = { id: 'd1', kind: 'INCIDENT_ALERT', severity: 'HIGH', threat: 'SQL Injection', incident: 'INC-2026-0101', outcome: 'SENT', recipients: 2 };

  it('signals when the report is written and when the Judge stamps it', () => {
    const p = dispatchPlan(d);
    const signals = (id: 'analyst' | 'judge') => (p.tasks[id] ?? []).filter((t) => t.kind === 'signal').map((t) => (t as { name: string }).name);
    expect(signals('analyst')).toContain('dispatch:d1:ready');
    expect(signals('judge')).toEqual(expect.arrayContaining(['dispatch:d1:stamped', 'dispatch:d1']));
    const judge = signals('judge');
    expect(judge.indexOf('dispatch:d1:stamped')).toBeLessThan(judge.indexOf('dispatch:d1'));
    const filed = dispatchPlan({ ...d, id: 'd2', outcome: 'FILED' });
    expect((filed.tasks.analyst ?? []).some((t) => t.kind === 'signal' && (t as { name: string }).name === 'dispatch:d2:ready')).toBe(true);
  });

  it('slows a routine down while it is filmed', () => {
    const tasks = dispatchPlan(d).tasks.judge ?? [];
    const slow = paced(tasks, 1.5);
    const total = (ts: typeof tasks) => ts.reduce((n, t) => n + ('duration' in t && typeof t.duration === 'number' ? t.duration : 0), 0);
    expect(total(slow)).toBeCloseTo(total(tasks) * 1.5);
    expect(paced(tasks, 1)).toBe(tasks);
  });
});

describe('stand-up facts', () => {
  const now = Date.parse('2026-12-23T12:00:00Z');
  const inc = (id: string, minAgo: number, extra: Partial<Incident> = {}): Incident =>
    ({
      id, title: `Detected: Threat ${id}`, description: '', severity: 'HIGH', status: 'NEW', attack_category: 'INITIAL_ACCESS',
      source_ip: '198.51.100.7', event_count: 3, human_approved: false,
      created_at: new Date(now - minAgo * 60_000).toISOString(), updated_at: new Date(now - minAgo * 60_000).toISOString(), ...extra,
    }) as Incident;
  const activity: NotificationActivity = {
    email: { configured: true, enabled: true },
    deliveries: [{ id: 'x', kind: 'INCIDENT_ALERT', incident_id: 'A', severity: 'HIGH', status: 'SENT', threat_name: null, recipients: 1, rule: null, at: '' }],
    reports: [],
  };

  it('recaps the last day of incidents with what happened to their email', () => {
    const r = recentIncidents([inc('B', 30), inc('A', 5), inc('OLD', 60 * 30)], activity, now);
    expect(r.map((i) => i.id)).toEqual(['A', 'B']);
    expect(r[0]).toMatchObject({ threat: 'Threat A', email: 'sent', agoMin: 5 });
    expect(r[1].email).toBe('none');
    expect(recentIncidents([inc('C', 5, { title: 'Remote Code Execution from 192.0.2.247' })], activity, now)[0].threat).toBe('Remote Code Execution');
    expect(recentIncidents([inc('A', 5)], { ...activity, email: { configured: false, enabled: false } }, now)[0].email).toBe('off');
  });

  it('lists threats learned this week, with their document and whether they can be replayed', () => {
    const t = (key: string, hoursAgo: number, extra: Partial<ThreatSummary> = {}) =>
      ({ key, name: key, source: 'LEARNED', created_at: new Date(now - hoursAgo * 3_600_000).toISOString(), detectable_patterns: 2, emulations: { WEB: { approved: 1, pending: 0, latest_status: 'APPROVED' } }, first_document_id: 'doc1', mitre_technique: 'T1190', ...extra }) as ThreatSummary;
    const r = recentlyLearned([t('Old', 24 * 9), t('Seed', 1, { source: 'SEED' }), t('New', 3)], { doc1: 'CISA advisory' }, now);
    expect(r).toEqual([{ name: 'New', agoHours: 3, source: 'CISA advisory', detections: 2, simulatable: true, technique: 'T1190' }]);
  });
});

describe('follow attacks toggle', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('is on by default, can be turned off, and is remembered', async () => {
    vi.spyOn(api, 'getPipelineRuns').mockResolvedValue([]);
    vi.spyOn(api, 'getThreats').mockResolvedValue([]);
    const ui = () => (
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <AgentFloorPageLazy />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const { unmount } = render(ui());
    const toggle = await screen.findByRole('button', { name: /Follow attacks/ });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(localStorage.getItem('sentrix_floor_follow_attacks')).toBe('off');
    unmount();
    render(ui());
    expect(await screen.findByRole('button', { name: /Follow attacks/ })).toHaveAttribute('aria-pressed', 'false');
  });
});
