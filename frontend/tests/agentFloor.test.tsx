import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { api } from '../src/services/api/apiClient';
import { useAuthStore } from '../src/stores/authStore';
import type { PipelineStep, ThreatPipelineRun, ThreatSummary } from '../src/types';
import { boardThreats, buildStoryboard, deriveBoard } from '../src/features/agentfloor/storyboard';
import { planBeat, planAgents, type Task } from '../src/features/agentfloor/planner';
import { alertPlan, dispatchPlan, logLine, paced, socRoutine, standupAgenda, standupTurn, toSocLog } from '../src/features/agentfloor/soc';
import { whatsNext } from '../src/features/agentfloor/handover';
import { NavGrid } from '../src/features/agentfloor/engine/nav';
import { OBSTACLES, SPOTS } from '../src/features/agentfloor/layout';

// WebGL is not available in jsdom: the page must still explain the run without the 3D office.
vi.mock('../src/features/agentfloor/engine/world', () => ({
  webglAvailable: () => false,
  OfficeWorld: class {},
}));

const at = (s: number) => new Date(Date.UTC(2026, 11, 15, 12, 0, s)).toISOString();
const step = (s: number, stage: string, status: string, message: string, threat: string | null = null, data?: Record<string, unknown>): PipelineStep => ({
  stage, status, message, threat, at: at(s), ...(data ? { data } : {}),
});

const CHECKS_FAIL = [
  { name: 'policy', status: 'pass' }, { name: 'execution', status: 'pass' }, { name: 'telemetry', status: 'pass' },
  { name: 'detection', status: 'fail', detail: 'recall 0%' }, { name: 'faithfulness', status: 'skip' },
];

function trainingRun(over: Partial<ThreatPipelineRun> = {}): ThreatPipelineRun {
  return {
    id: 'run-1', document_id: 'doc-1', document_title: 'LDAP injection research', threat_id: null, threat_key: null,
    trigger: 'TRAINING', status: 'AWAITING_APPROVAL', stage: 'AWAITING_APPROVAL',
    summary: { new_threats: ['LDAP_INJECTION'], known_threats: [], emulation_ids: ['e3'] },
    created_at: at(0), updated_at: at(90),
    steps: [
      step(1, 'DISCOVER', 'running', 'Threat Analyst is reading the document'),
      step(8, 'DISCOVER', 'done', 'new threat(s) learned: LDAP_INJECTION', null, { new: ['LDAP_INJECTION'], known: [], names: { LDAP_INJECTION: 'LDAP Injection' } }),
      step(15, 'DETECT', 'done', 'Detections validated and live: LDAP_INJECTION (5)', null, { threats: [{ key: 'LDAP_INJECTION', count: 5 }] }),
      step(16, 'EMULATE', 'running', '1 emulation(s) to build'),
      step(20, 'EMULATE', 'running', 'Attempt 1: writing web emulation', 'LDAP_INJECTION', { attempt: 1, mode: 'build', surface: 'WEB' }),
      step(30, 'EMULATE', 'done', 'Attempt 1: code written (6 lines)', 'LDAP_INJECTION', { attempt: 1, lines: 6, code_preview: 'def generate(ctx):\n    ...' }),
      step(32, 'VERIFY', 'running', 'Attempt 1: sandbox run and checks', 'LDAP_INJECTION', { attempt: 1 }),
      step(40, 'VERIFY', 'failed', 'Attempt 1 rejected at detection: recall 0%', 'LDAP_INJECTION', { attempt: 1, passed: false, failure: 'detection', checks: CHECKS_FAIL, score: { threat_recall: 0 } }),
      step(42, 'REFINE', 'running', 'Detections miss the verified attack: writing new detections', 'LDAP_INJECTION', { missed: 24 }),
      step(50, 'REFINE', 'done', '2 new detection(s) live after validation, 0 rejected', 'LDAP_INJECTION', { added: 2, rejected: 0, names: ['Wildcard uid probe'] }),
      step(52, 'EMULATE', 'running', 'Attempt 2: writing web emulation', 'LDAP_INJECTION', { attempt: 2, mode: 'build', has_feedback: true }),
      step(60, 'EMULATE', 'done', 'Attempt 2: code written (6 lines)', 'LDAP_INJECTION', { attempt: 2, lines: 6 }),
      step(62, 'VERIFY', 'running', 'Attempt 2: sandbox run and checks', 'LDAP_INJECTION', { attempt: 2 }),
      // a legacy step without structured data: the checks are recovered from the message
      step(70, 'VERIFY', 'done', 'Verified: policy pass; execution pass; telemetry pass; detection pass; faithfulness pass', 'LDAP_INJECTION'),
      step(71, 'AWAITING_APPROVAL', 'waiting', 'LDAP Injection v3 passed verification', 'LDAP_INJECTION', { version: 3 }),
    ],
    ...over,
  };
}

describe('storyboard', () => {
  it('turns a training run into one beat per agent action, in order', () => {
    const beats = buildStoryboard(trainingRun());
    expect(beats.map((b) => b.kind)).toEqual([
      'intake', 'discover_start', 'discover_done', 'detect_done', 'handoff',
      'emulate_start', 'emulate_done', 'verify_start', 'verify_fail', 'refine_start', 'refine_done',
      'emulate_start', 'emulate_done', 'verify_start', 'verify_pass', 'awaiting',
    ]);
    expect(beats.map((b) => b.agent)).toEqual([
      'analyst', 'analyst', 'analyst', 'detection', 'analyst',
      'engineer', 'engineer', 'judge', 'judge', 'detection', 'detection',
      'engineer', 'engineer', 'judge', 'judge', 'judge',
    ]);
    expect(beats[2].title).toBe('Learned LDAP Injection');
    expect(beats[8].data.failure).toBe('detection');
    expect(beats[14].data.checks?.map((c) => c.status)).toEqual(['pass', 'pass', 'pass', 'pass', 'pass']);
    expect(beats.some((b) => b.live)).toBe(false);
  });

  it('marks the newest step of a running pipeline as live', () => {
    const run = trainingRun({ status: 'RUNNING' });
    run.steps = run.steps.slice(0, 5);
    const beats = buildStoryboard(run);
    expect(beats[beats.length - 1]).toMatchObject({ kind: 'emulate_start', live: true });
  });

  it('shows an AI rewrite request with the admin instruction', () => {
    const run = trainingRun({
      trigger: 'REWRITE', threat_key: 'LDAP_INJECTION',
      steps: [
        step(1, 'EMULATE', 'queued', 'admin asked the AI: add slow probing from a second IP', 'LDAP_INJECTION', { mode: 'rewrite', instruction: 'add slow probing from a second IP', by: 'admin' }),
        step(3, 'EMULATE', 'running', 'Attempt 1: writing web emulation', 'LDAP_INJECTION', { attempt: 1, mode: 'rewrite', instruction: 'add slow probing from a second IP' }),
      ],
    });
    const beats = buildStoryboard(run);
    expect(beats[0]).toMatchObject({ kind: 'request', agent: 'engineer', title: 'Rewrite requested' });
    expect(beats[0].narration).toContain('add slow probing from a second IP');
    expect(beats[1].title).toMatch(/^Rewriting code/);
  });

  it('derives what the office shows at any point of the story', () => {
    const beats = buildStoryboard(trainingRun());
    expect(deriveBoard(beats, 0)).toMatchObject({ stickies: [], detectionsLive: 0, tray: 'empty' });
    const mid = deriveBoard(beats, 9);
    expect(mid.stickies.map((s) => s.name)).toEqual(['LDAP Injection']);
    expect(mid).toMatchObject({ detectionsLive: 5, attempts: 1, verdict: 'fail', lastRecall: 0 });
    const end = deriveBoard(beats, beats.length);
    expect(end).toMatchObject({ detectionsLive: 7, attempts: 2, verdict: 'pass', tray: 'waiting', stage: 'AWAITING_APPROVAL' });
  });
});

describe('document reading', () => {
  const reading = trainingRun({
    status: 'RUNNING',
    steps: [
      step(0, 'READ', 'running', 'Threat Analyst opened "LDAP"', null, { phase: 'open', document: 'LDAP', pages: 3 }),
      step(2, 'READ', 'done', 'Split into 4 chunk(s)', null, { phase: 'chunk', chunks: 4, tokens: 1800, headings: ['Overview', 'Detection'] }),
      step(3, 'READ', 'done', 'Embedded 4 chunk(s)', null, { phase: 'embed', chunks: 4, model: 'granite' }),
      step(5, 'READ', 'done', 'Extracted 12 entities', null, { phase: 'extract', entities: 12, relations: 9, sample: ['LDAP', 'uid=*'] }),
      step(6, 'DISCOVER', 'running', 'Threat Analyst is looking for attack techniques'),
      step(8, 'DISCOVER', 'done', 'new threat(s) learned: LDAP_INJECTION', null, { new: ['LDAP_INJECTION'], known: [], names: { LDAP_INJECTION: 'LDAP Injection' } }),
      step(9, 'INDEX', 'done', 'Knowledge graph updated', null, { phase: 'graph', entities: 12, relations: 9, patterns: 5 }),
      step(10, 'INDEX', 'done', 'Indexed', null, { phase: 'index', chunks: 4 }),
    ],
  });

  it('shows the analyst reading the document before any threat is found', () => {
    const beats = buildStoryboard(reading);
    expect(beats.map((b) => (b.kind === 'read' ? `read:${b.data.phase}` : b.kind))).toEqual([
      'intake', 'read:open', 'read:chunk', 'read:embed', 'read:extract', 'discover_start', 'discover_done', 'read:graph', 'read:index',
    ]);
    expect(beats.filter((b) => b.kind === 'read').every((b) => b.agent === 'analyst')).toBe(true);
    expect(beats[2].title).toBe('Split into 4 chunks');
    const board = deriveBoard(beats, beats.length);
    expect(board.reading).toEqual({ chunks: 4, entities: 12, relations: 9, indexed: true });
    expect(board.stickies.map((s) => s.key)).toEqual(['LDAP_INJECTION']);
  });

  it('acts each reading phase out at the desk, with the real facts on screen', () => {
    const beats = buildStoryboard(reading);
    const extract = planBeat(beats[4]).tasks.analyst ?? [];
    const screen = extract.find((t) => t.kind === 'effect') as Extract<Task, { kind: 'effect' }>;
    expect(screen.effect).toMatchObject({ type: 'screen', screen: 'analyst', content: { mode: 'document', highlights: ['LDAP', 'uid=*'] } });
    expect(extract.some((t) => t.kind === 'hold' && t.prop === 'magnifier')).toBe(true);
    const graph = planBeat(beats[7]).tasks.analyst ?? [];
    expect(graph).toContainEqual({ kind: 'goto', spot: 'bookshelf' });
  });
});

describe('threat board', () => {
  const threat = (key: string, over: Partial<ThreatSummary>): ThreatSummary => ({
    id: key, key, name: key, kind: 'ATTACK', source: 'SEED', category: 'INITIAL_ACCESS', mitre_technique: null, severity: 'HIGH',
    event_type: 'WEB', description: '', surfaces: ['WEB'], learned_by: 'seed', patterns: 0, detectable_patterns: 0, evidence_count: 0,
    emulations: {}, pending_approval: 0, created_at: at(0), updated_at: at(0), ...over,
  } as ThreatSummary);

  it('lists only learned threats, tagged by whether they can be simulated yet', () => {
    const items = boardThreats([
      threat('BOT', { emulations: { WEB: { approved: 1, pending: 0, latest_status: 'APPROVED' } } }),
      threat('SQLI', { detectable_patterns: 4, emulations: { WEB: { approved: 1, pending: 0, latest_status: 'APPROVED' } } }),
      threat('LDAP', { source: 'LEARNED', detectable_patterns: 2, pending_approval: 1, emulations: { WEB: { approved: null, pending: 1, latest_status: 'AWAITING_APPROVAL' } } }),
      threat('NEWT', { source: 'LEARNED', detectable_patterns: 1 }),
    ] as ThreatSummary[]);
    expect(items).toEqual([
      { key: 'LDAP', name: 'LDAP', status: 'approval' },
      { key: 'NEWT', name: 'NEWT', status: 'learning' },
      { key: 'SQLI', name: 'SQLI', status: 'ready' },
    ]);
  });
});

describe('planner', () => {
  const beats = buildStoryboard(trainingRun());

  it('has the analyst pin one sticky note per threat on the board', () => {
    const plan = planBeat(beats[2], 'LDAP Injection');
    const tasks = plan.tasks.analyst ?? [];
    expect(tasks.some((t) => t.kind === 'goto' && t.spot === 'whiteboard')).toBe(true);
    const stickies = tasks.filter((t): t is Extract<Task, { kind: 'effect' }> => t.kind === 'effect' && t.effect.type === 'sticky');
    expect(stickies.map((t) => (t.effect as { key: string }).key)).toEqual(['LDAP_INJECTION']);
  });

  it('coordinates handoffs: the receiver waits for the giver to arrive', () => {
    const plan = planBeat(beats[6]);
    expect(planAgents(plan).sort()).toEqual(['engineer', 'judge']);
    const signal = plan.tasks.engineer?.find((t) => t.kind === 'signal') as Extract<Task, { kind: 'signal' }>;
    const wait = plan.tasks.judge?.find((t) => t.kind === 'await') as Extract<Task, { kind: 'await' }>;
    expect(signal.name).toBe(wait.name);
    expect(plan.tasks.engineer?.some((t) => t.kind === 'give' && t.to === 'judge')).toBe(true);
    // the real code the AI wrote goes on the engineer's screen
    expect(plan.effects).toContainEqual(expect.objectContaining({ type: 'screen', screen: 'engineer', content: expect.objectContaining({ code: 'def generate(ctx):\n    ...' }) }));
  });

  it('keeps live work open until the next step arrives, and bounds it in a replay', () => {
    const run = trainingRun({ status: 'RUNNING' });
    run.steps = run.steps.slice(0, 5);
    const live = buildStoryboard(run);
    const work = (planBeat(live[live.length - 1]).tasks.engineer ?? []).find((t) => t.kind === 'work') as Extract<Task, { kind: 'work' }>;
    expect(work.open).toBe(true);
    const replayWork = (planBeat(beats[5]).tasks.engineer ?? []).find((t) => t.kind === 'work') as Extract<Task, { kind: 'work' }>;
    expect(replayWork.open).toBe(false);
  });

  it('stamps the verdict and takes the verified emulation to the approval tray', () => {
    const verdict = planBeat(beats[14]);
    expect(verdict.tasks.judge?.some((t) => t.kind === 'act' && t.activity === 'stamp')).toBe(true);
    expect(verdict.tasks.judge?.some((t) => t.kind === 'effect' && t.effect.type === 'stampMark' && t.effect.passed)).toBe(true);
    const awaiting = planBeat(beats[15]);
    expect(awaiting.tasks.judge?.some((t) => t.kind === 'effect' && t.effect.type === 'tray' && t.effect.state === 'waiting')).toBe(true);
    expect(planAgents(awaiting)).toHaveLength(4);
  });

  it('is deterministic', () => {
    expect(JSON.stringify(beats.map((b) => planBeat(b)))).toBe(JSON.stringify(beats.map((b) => planBeat(b))));
  });
});

describe('SOC mode', () => {
  const facts = { threats: 3, ready: 2, approval: 1, learning: 0, detections: 9, documents: 2 };
  const AG = ['analyst', 'detection', 'engineer', 'judge'] as const;

  it('keeps free agents at fixed duty stations: no random walks', () => {
    for (const a of AG) {
      for (const ctx of ['monitoring', 'between'] as const) {
        const r = socRoutine(a, ctx);
        const gotos = r.tasks.filter((t) => t.kind === 'goto');
        expect(gotos).toHaveLength(1);
        expect(gotos[0]).toMatchObject({ sit: true });
        // the same call always gives the same plan
        expect(JSON.stringify(socRoutine(a, ctx))).toBe(JSON.stringify(r));
      }
    }
    expect(socRoutine('judge', 'waiting').tasks[0]).toMatchObject({ kind: 'goto', spot: 'tray' });
  });

  it('runs the stand-up at the meeting table, from the standing items when nothing is new', () => {
    const speakers = [0, 1, 2, 3, 4].map((i) => standupTurn(i, facts).speaker);
    expect(speakers).toEqual(['analyst', 'detection', 'engineer', 'judge', 'analyst']);
    const turn = standupTurn(2, facts);
    for (const a of AG) expect(String((turn.tasks[a][0] as { spot: string }).spot)).toMatch(/^meeting/);
    expect(turn.line).toContain('2 emulations ready');
    expect(standupTurn(3, facts).line).toContain('1 emulation wait');
    // the standing items rotate from round to round, so the meeting does not repeat itself
    expect(standupTurn(0, facts, 1).line).not.toBe(standupTurn(0, facts, 0).line);
  });

  it('talks about the latest incident, its email and newly learned attacks', () => {
    const f = {
      ...facts,
      incidents: [
        { id: 'INC-2026-0101', threat: 'SQL Injection', ip: '198.51.100.7', severity: 'HIGH', status: 'NEW', technique: 'T1190', events: 12, agoMin: 4, email: 'sent' as const },
        { id: 'INC-2026-0100', threat: 'SSH Brute Force', ip: '203.0.113.9', severity: 'MEDIUM', status: 'CONTAINED', technique: 'T1110', events: 40, agoMin: 90, email: 'none' as const },
      ],
      learned: [{ name: 'Log4Shell', agoHours: 2, source: 'CISA advisory', detections: 3, simulatable: false, technique: 'T1190' }],
    };
    const agenda = standupAgenda(f);
    const text = agenda.map((l) => `${l.speaker}: ${l.line}`).join('\n');
    expect(agenda[0]).toMatchObject({ speaker: 'detection' });
    expect(text).toContain('INC-2026-0101, SQL Injection from 198.51.100.7');
    expect(text).toMatch(/analyst: I triaged it as HIGH, MITRE T1190/);
    expect(text).toMatch(/judge: The HIGH alert email for it went out/);
    expect(text).toMatch(/analyst: New 2 h ago: we learned Log4Shell from "CISA advisory"/);
    expect(text).toMatch(/detection: Log4Shell has 3 detections live/);
    expect(text).toMatch(/engineer: Its emulation is not approved yet/);
    expect(agenda[agenda.length - 1]).toMatchObject({ speaker: 'judge', line: expect.stringContaining('wait for your approval') });
    // the next round recaps the other incident
    expect(standupAgenda(f, 1)[0].line).toContain('INC-2026-0100');
    expect(standupAgenda(f, 1).map((l) => l.line).join(' ')).toContain('do not send MEDIUM alerts right away');
    // the engineer sums up the day, grouping repeats
    const same = { ...f, incidents: [f.incidents[0], { ...f.incidents[0], id: 'INC-2' }, { ...f.incidents[1], email: 'unknown' as const, status: 'NEW' }] };
    expect(standupAgenda(same).map((l) => l.line).join(' ')).toContain('3 incidents in the last day: 2× SQL Injection, SSH Brute Force.');
    // no email outcome to report: the Judge reminds that the response waits for a human
    expect(standupAgenda(same, 2).find((l) => l.speaker === 'judge')?.line).toContain('until an analyst approves it');
  });

  it('reacts to a learned detection like a SOC team', () => {
    const p = alertPlan({ key: 'SQLI', name: 'SQL Injection', ip: '198.51.100.7', count: 4, confidence: 0.9, simulated: true });
    expect(p.effects).toContainEqual({ type: 'rack', state: 'alert' });
    expect(p.effects.find((e) => e.type === 'screen')).toMatchObject({ screen: 'detection', content: { mode: 'alert', threat: 'SQL Injection' } });
    const says = (a: (typeof AG)[number]) => (p.tasks[a] ?? []).map((t) => ('say' in t ? t.say : t.kind === 'say' ? t.text : '')).join(' ');
    expect(says('detection')).toContain('SQL Injection from 198.51.100.7');
    expect((p.tasks.analyst ?? []).some((t) => t.kind === 'goto' && t.spot === 'detectionDesk')).toBe(true);
    expect(says('engineer')).toMatch(/red-team emulation/);
    expect(says('judge')).toMatch(/No automatic response/);
  });

  it('turns log records into screen lines and alerts', () => {
    const log = toSocLog(
      { id: 'r1', timestamp: '2026-12-15T10:00:01Z', method: 'GET', path: '/api/products', status: 403, client_ip: '192.0.2.50', threat: { scenario: 'SQLI', signature: 'sqli' }, detections: [{ threat_key: 'SQLI', name: 'Union probe', confidence: 0.8 }] },
      { SQLI: 'SQL Injection' },
    );
    expect(log.attack).toEqual({ key: 'SQLI', name: 'SQL Injection' });
    expect(log.detected[0]).toMatchObject({ key: 'SQLI', name: 'SQL Injection' });
    expect(logLine(log).tone).toBe('hit');
    const ops = toSocLog({ id: 'r2', timestamp: '2026-12-15T10:00:01Z', method: 'GET', path: '/', status: 503, client_ip: '10.0.0.1', threat: { scenario: 'UPSTREAM', kind: 'OPERATIONAL' } });
    expect(ops.attack).toBeNull();
    expect(logLine(ops).tone).toBe('bad');
  });
});

describe('who takes over next', () => {
  it('names the next agent for each step of a run', () => {
    const beats = buildStoryboard(trainingRun());
    const next = (kind: string) => whatsNext(beats.find((b) => b.kind === kind) ?? null, true);
    expect(next('discover_done')?.agent).toBe('detection');
    expect(next('detect_done')?.agent).toBe('engineer');
    expect(next('emulate_done')?.agent).toBe('judge');
    expect(next('verify_fail')?.agent).toBe('detection');
    expect(next('awaiting')).toMatchObject({ agent: null, human: true });
  });
});

describe('navigation', () => {
  it('walks around furniture to every spot', () => {
    const nav = new NavGrid();
    const spots = Object.values(SPOTS);
    for (const from of spots) {
      for (const to of spots) {
        const path = nav.path(from.at, to.at);
        expect(path[path.length - 1]).toEqual(to.at);
        // every intermediate leg stays on free floor
        for (let i = 1; i < path.length - 1; i++) expect(nav.lineOfSight(path[i - 1], path[i])).toBe(true);
      }
    }
    // no waypoint lies inside a piece of furniture
    const p = nav.path(SPOTS.intake.at, SPOTS.analystSeat.at);
    for (const [x, z] of p.slice(0, -1)) {
      for (const [x0, z0, x1, z1] of OBSTACLES) expect(x > x0 && x < x1 && z > z0 && z < z1).toBe(false);
    }
  });
});

/** Each stepper step as "Label: state", without the step number shown in a not-started circle. */
const stepWords = (progress: HTMLElement) =>
  within(progress).getAllByRole('listitem').map((li) => (li.textContent ?? '').replace(/^\d+/, ''));

describe('Agent Floor page', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows where training is, what is happening now and every step, and degrades without WebGL', async () => {
    vi.spyOn(api, 'getPipelineRuns').mockResolvedValue([trainingRun()]);
    vi.spyOn(api, 'getThreats').mockResolvedValue([]);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/knowledge/agents']}>
          <AgentFloorPageLazy />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const progress = await screen.findByRole('region', { name: 'Training progress' });
    expect(await within(progress).findByText('Training · LDAP injection research')).toBeInTheDocument();
    expect(stepWords(progress)).toEqual([
      'Read: done', 'Learn: done', 'Detect: done', 'Simulate: done', 'Approve: waiting for you', 'Ready: not started',
    ]);
    // the approval wait is the administrator's time: the run took 71 s of work
    expect(within(progress).getByText('Took 1 min 11 s')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Now' })).toHaveTextContent('Nothing learned yet');
    fireEvent.click(screen.getByText('Every training step'));
    const timeline = await screen.findByRole('list', { name: 'Pipeline timeline' });
    await waitFor(() => expect(within(timeline).getAllByRole('button')).toHaveLength(16));
    expect(within(timeline).getByText('Learned LDAP Injection')).toBeInTheDocument();
    expect(await screen.findByText(/3D needs WebGL/)).toBeInTheDocument();
  });

  it('reviews and approves an emulation on the floor, then offers to simulate it', async () => {
    useAuthStore.setState({ user: { id: 'u1', username: 'admin', role: 'admin' } as never });
    vi.spyOn(api, 'getPipelineRuns').mockResolvedValue([trainingRun()]);
    vi.spyOn(api, 'getThreats').mockResolvedValue([{ id: 't1', key: 'LDAP_INJECTION', name: 'LDAP Injection', detectable_patterns: 5, source: 'LEARNED', pending_approval: 1, emulations: {} } as unknown as ThreatSummary]);
    vi.spyOn(api, 'streamWebLogs').mockImplementation(() => new Promise(() => {}));
    vi.spyOn(api, 'getWebLogScenarios').mockResolvedValue([]);
    const summary = { id: 'e3', threat_id: 't1', surface: 'WEB', version: 3, status: 'AWAITING_APPROVAL', authored_by: 'template', description: 'LDAP filter injection probes', attempts: 1 };
    vi.spyOn(api, 'getThreat').mockResolvedValue({ id: 't1', key: 'LDAP_INJECTION', name: 'LDAP Injection', mitre_technique: 'T1190', emulations: [summary] } as never);
    vi.spyOn(api, 'getEmulation').mockResolvedValue({
      ...summary, code: 'def generate(ctx):\n    yield ctx.web(path="/login")',
      verification: { passed: true, failure: null, checks: [{ name: 'detection', status: 'pass', detail: 'recall 100%' }], score: { records: 40, threat_recall: 1 } },
      sample_output: [], runs: [],
    } as never);
    const approve = vi.spyOn(api, 'approveEmulation').mockResolvedValue({ ...summary, status: 'APPROVED' } as never);
    const burst = vi.spyOn(api, 'burstWebLogs').mockResolvedValue({ scenario: 'LDAP_INJECTION', records: 20, escalated: 1 });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/knowledge/agents']}>
          <AgentFloorPageLazy />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const now = await screen.findByRole('region', { name: 'Now' });
    await waitFor(() => expect(now).toHaveTextContent('Approve the LDAP Injection simulation'));
    fireEvent.click(within(now).getByRole('button', { name: 'Review & approve' }));
    expect(await screen.findByLabelText('Emulation code')).toHaveTextContent('def generate(ctx)');
    expect(screen.getByText('recall 100%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Approve & publish/ }));
    await waitFor(() => expect(approve).toHaveBeenCalledWith('e3', undefined));
    fireEvent.click(await screen.findByRole('button', { name: /Simulate it now/ }));
    await waitFor(() => expect(burst).toHaveBeenCalledWith('LDAP_INJECTION', 20));
  });
});

describe('Agent Floor next steps', () => {
  afterEach(() => vi.restoreAllMocks());
  const renderAt = (path: string) =>
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[path]}>
          <AgentFloorPageLazy />
        </MemoryRouter>
      </QueryClientProvider>,
    );

  it('simulates an approved threat right on the floor', async () => {
    const run = trainingRun({ status: 'DONE' });
    run.steps = [...run.steps, step(95, 'APPROVAL', 'done', 'LDAP Injection v3 approved by admin', null, { decision: 'approved', by: 'admin', version: 3 })];
    vi.spyOn(api, 'getPipelineRuns').mockResolvedValue([run]);
    vi.spyOn(api, 'getThreats').mockResolvedValue([]);
    vi.spyOn(api, 'streamWebLogs').mockImplementation(() => new Promise(() => {}));
    vi.spyOn(api, 'getWebLogScenarios').mockResolvedValue([
      { key: 'LDAP_INJECTION', name: 'LDAP Injection', description: '', category: 'INITIAL_ACCESS', mitre: 'T1190', severity: 'HIGH', max_rate: 5, learned: true, detectable_patterns: 2 },
    ]);
    const burst = vi.spyOn(api, 'burstWebLogs').mockResolvedValue({ scenario: 'LDAP_INJECTION', records: 20, escalated: 1 });
    renderAt('/knowledge/agents');
    const progress = await screen.findByRole('region', { name: 'Training progress' });
    await waitFor(() => expect(stepWords(progress).slice(4)).toEqual(['Approve: done', 'Ready: done']));
    const bar = screen.getByRole('region', { name: 'Simulate a learned threat' });
    fireEvent.click(await within(bar).findByRole('button', { name: 'Simulate LDAP Injection' }));
    await waitFor(() => expect(burst).toHaveBeenCalledWith('LDAP_INJECTION', 20));
  });

  it('simulates an event-surface threat through the event simulator', async () => {
    vi.spyOn(api, 'getPipelineRuns').mockResolvedValue([trainingRun({ status: 'DONE' })]);
    vi.spyOn(api, 'getThreats').mockResolvedValue([
      {
        id: 't2', key: 'PASSWORD_SPRAYING', name: 'Password Spraying', kind: 'ATTACK', source: 'LEARNED', category: 'CREDENTIAL_ACCESS',
        mitre_technique: 'T1110.003', severity: 'HIGH', event_type: 'AUTH_FAILURE', description: '', surfaces: ['EVENT'], learned_by: 'ai',
        patterns: 7, detectable_patterns: 6, evidence_count: 1,
        emulations: { EVENT: { approved: 1, pending: 0, latest_status: 'APPROVED' } }, pending_approval: 0, created_at: at(0), updated_at: at(0),
      } as ThreatSummary,
    ]);
    vi.spyOn(api, 'streamWebLogs').mockImplementation(() => new Promise(() => {}));
    vi.spyOn(api, 'getWebLogScenarios').mockResolvedValue([]);
    vi.spyOn(api, 'getSimulatorScenarios').mockResolvedValue([
      { key: 'PASSWORD_SPRAYING', name: 'Password Spraying', category: 'CREDENTIAL_ACCESS', description: '', vector: 'auth', mitre: 'T1110.003',
        severity: 'HIGH', event_type: 'AUTH_FAILURE', learned: true, detectable_patterns: 6, known_patterns: 7, documents: [] },
    ]);
    const web = vi.spyOn(api, 'burstWebLogs');
    const burst = vi.spyOn(api, 'triggerSimulatorBurst').mockResolvedValue({ records: [
      { id: 'e1', timestamp: at(0), event_type: 'AUTH_FAILURE', source_ip: '198.51.100.9', signature: 'auth.login_failed',
        detections: [{ threat_key: 'PASSWORD_SPRAYING', name: 'spray', confidence: 0.8 }] },
    ] });
    renderAt('/knowledge/agents');
    const panel = await screen.findByRole('region', { name: 'Simulate a learned threat' });
    fireEvent.click(await within(panel).findByRole('button', { name: 'Simulate Password Spraying' }));
    await waitFor(() => expect(burst).toHaveBeenCalledWith('PASSWORD_SPRAYING', 20));
    expect(web).not.toHaveBeenCalled();
    expect(await screen.findByText(/AUTH_FAILURE auth.login_failed/)).toBeInTheDocument();
  });

  it('waits for a just-uploaded document to start training', async () => {
    vi.spyOn(api, 'getPipelineRuns').mockResolvedValue([trainingRun()]);
    vi.spyOn(api, 'getThreats').mockResolvedValue([]);
    renderAt('/knowledge/agents?doc=doc-new');
    expect(await screen.findByText(/Waiting for a training worker/)).toBeInTheDocument();
  });
});

describe('Agent Floor red team', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lists learned threats and simulates one in the lab', async () => {
    vi.spyOn(api, 'getPipelineRuns').mockResolvedValue([]);
    vi.spyOn(api, 'getThreats').mockResolvedValue([]);
    vi.spyOn(api, 'streamWebLogs').mockImplementation(() => new Promise(() => {}));
    vi.spyOn(api, 'getWebLogScenarios').mockResolvedValue([
      { key: 'SQLI', name: 'SQL Injection', description: '', category: 'INITIAL_ACCESS', mitre: 'T1190', severity: 'HIGH', max_rate: 5, learned: true, detectable_patterns: 3 },
      { key: 'LOCKED', name: 'Not learned', description: '', category: 'X', mitre: null, severity: 'LOW', max_rate: 5, learned: false },
      { key: 'UPSTREAM', name: 'Upstream outage', description: '', category: 'OPS', mitre: null, severity: 'LOW', max_rate: 5, operational: true },
    ]);
    const burst = vi.spyOn(api, 'burstWebLogs').mockResolvedValue({ scenario: 'SQLI', records: 20, escalated: 2 });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/knowledge/agents']}>
          <AgentFloorPageLazy />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const list = await screen.findByRole('list', { name: 'Learned threats' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    fireEvent.click(within(list).getByRole('button', { name: 'Simulate SQL Injection' }));
    await waitFor(() => expect(burst).toHaveBeenCalledWith('SQLI', 20));
  });
});

// imported last so the world mock above applies
import { AgentFloorPage as AgentFloorPageLazy } from '../src/features/agentfloor/AgentFloorPage';
