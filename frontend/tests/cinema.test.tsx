import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { CINE_STEPS, IDLE, TIMING, cineCaption, cineEvent, cineTick, ease, moveSeconds, shotFor, type CineEvent, type CineState } from '@/features/agentfloor/cinema';
import { AgentFloorPage as AgentFloorPageLazy } from '@/features/agentfloor/AgentFloorPage';
import { api } from '@/services/api/apiClient';

/** Feed events at given times and tick every 0.1 s; return the steps visited in order. */
function play(script: [number, CineEvent][], until: number): { steps: string[]; state: CineState } {
  let s = IDLE;
  const steps: string[] = [];
  const queue = [...script];
  for (let t = 0; t <= until; t = Math.round((t + 0.1) * 10) / 10) {
    while (queue.length && queue[0][0] <= t) s = cineEvent(s, queue.shift()![1], t);
    s = cineTick(s, t);
    const name = s.step ?? 'idle';
    if (steps[steps.length - 1] !== name) steps.push(name);
  }
  return { steps, state: s };
}

describe('attack cinematography', () => {
  it('follows an attack from the hacker to the alert email in order, then hands the camera back', () => {
    const { steps } = play(
      [
        [0, { type: 'attack', threat: 'SQL injection' }],
        [2, { type: 'alert', threat: 'SQL injection', ip: '203.0.113.34' }], // detected while the hacker is on screen
        [20, { type: 'dispatch', outcome: 'SENT', severity: 'CRITICAL' }],
        [28, { type: 'reportReady' }],
        [36, { type: 'mailed' }],
      ],
      60,
    );
    expect(steps).toEqual(['attack', 'logs', 'detect', 'alert', 'triage', 'report', 'review', 'email', 'wrap', 'idle']);
  });

  it('waits on each step for its real event, so shots match what the agents do', () => {
    let s = cineEvent(IDLE, { type: 'attack', threat: 'LDAP Injection' }, 0);
    s = cineTick(s, TIMING.attack);
    expect(s.step).toBe('logs');
    s = cineTick(s, TIMING.attack + TIMING.logsMin + 2);
    expect(s.step).toBe('logs'); // no detection yet: keep watching the server logs
    s = cineEvent(s, { type: 'alert', threat: 'LDAP Injection', ip: '198.51.100.7' }, 9);
    s = cineTick(s, 9);
    expect(s.step).toBe('detect');
    expect(cineCaption(s)).toBe('A learned detection fires: LDAP Injection from 198.51.100.7');
  });

  it('gives up instead of stranding the camera when nothing is detected or no email is due', () => {
    const undetected = play([[0, { type: 'attack', threat: 'XSS' }]], 40);
    expect(undetected.steps).toEqual(['attack', 'logs', 'wrap', 'idle']);
    const noMail = play([[0, { type: 'attack', threat: 'Scraping' }], [1, { type: 'alert', threat: 'Scraping', ip: '192.0.2.9' }]], 90);
    expect(noMail.steps).toEqual(['attack', 'logs', 'detect', 'alert', 'triage', 'wrap', 'idle']);
    // the last caption says why it ended
    let s = cineEvent(IDLE, { type: 'attack', threat: 'XSS' }, 0);
    s = cineTick(cineTick(s, TIMING.attack), TIMING.attack + TIMING.logsMax);
    expect(cineCaption(s)).toBe('XSS was not detected this time');
  });

  it('films a filed report without the Judge review when email is off', () => {
    const { steps, state } = play(
      [
        [0, { type: 'attack', threat: 'SQL injection' }],
        [1, { type: 'alert', threat: 'SQL injection', ip: '203.0.113.34' }],
        [16, { type: 'dispatch', outcome: 'FILED', severity: 'HIGH' }],
        [26, { type: 'mailed' }],
      ],
      60,
    );
    expect(steps).toEqual(['attack', 'logs', 'detect', 'alert', 'triage', 'report', 'email', 'wrap', 'idle']);
    expect(state.step).toBeNull();
    const filed = { ...IDLE, step: 'email' as const, dispatch: { outcome: 'FILED' as const, severity: 'HIGH' } };
    expect(cineCaption(filed)).toBe('Email alerts are off, so the report is filed in Reports');
    expect(shotFor(filed)).toMatchObject({ kind: 'track', agent: 'analyst' });
  });

  it('ignores new attacks mid-sequence (live mode) and stops on demand', () => {
    let s = cineEvent(IDLE, { type: 'attack', threat: 'SQL injection' }, 0);
    s = cineEvent(s, { type: 'attack', threat: 'XSS' }, 1);
    expect(s.threat).toBe('SQL injection');
    expect(cineEvent(s, { type: 'stop' }, 2)).toEqual(IDLE);
    // events without a sequence change nothing
    expect(cineEvent(IDLE, { type: 'alert', threat: 'x', ip: 'y' }, 0)).toEqual(IDLE);
  });

  it('keeps every fixed shot on the open side of the office (the orbit limits), so taking control never jumps', () => {
    for (const step of CINE_STEPS) {
      for (const outcome of ['SENT', 'FILED'] as const) {
        const shot = shotFor({ ...IDLE, step, dispatch: { outcome, severity: 'HIGH' } });
        expect(shot).not.toBeNull();
        if (shot?.kind !== 'fixed') continue;
        const [dx, dy, dz] = shot.pos.map((v, i) => v - shot.target[i]);
        const azimuth = Math.atan2(dx, dz);
        const polar = Math.acos(dy / Math.hypot(dx, dy, dz));
        expect(azimuth, `${step} azimuth`).toBeGreaterThanOrEqual(-0.32);
        expect(azimuth, `${step} azimuth`).toBeLessThanOrEqual(1.78);
        expect(polar, `${step} polar`).toBeGreaterThanOrEqual(0.15);
        expect(polar, `${step} polar`).toBeLessThanOrEqual(1.38);
      }
    }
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
