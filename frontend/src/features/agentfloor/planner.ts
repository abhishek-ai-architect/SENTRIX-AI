/**
 * Planner: turns one storyboard beat into a choreography, i.e. a task list per agent plus the
 * world changes those tasks cause (screens, sticky notes, the approval tray, the sandbox rack).
 *
 * The planner is pure: the 3D actors execute the tasks, and tests can check the plans directly.
 * Agents coordinate through named signals (a handoff waits until the giver has arrived).
 */
import type { AgentId } from './agents';
import { HOME, type SpotId, type Vec2 } from './layout';
import type { Beat, Check } from './storyboard';

export type Activity =
  | 'idle'
  | 'type'
  | 'read'
  | 'write'
  | 'point'
  | 'inspect'
  | 'stamp'
  | 'celebrate'
  | 'frustrated'
  | 'think'
  | 'talk'
  | 'give'
  | 'receive'
  | 'insert'
  | 'pickup'
  | 'putdown'
  | 'sip'
  | 'shrug'
  | 'nod'
  | 'stretch'
  | 'lookAround'
  | 'browse'
  | 'wave';

export type Mood = 'neutral' | 'happy' | 'focused' | 'worried' | 'surprised' | 'proud' | 'sad';

export type PropKind = 'document' | 'folder' | 'codeCard' | 'envelope' | 'mug' | 'tablet' | 'book' | 'stamp' | 'magnifier';

export type ScreenId = 'analyst' | 'detection' | 'engineer' | 'judge' | 'rack' | 'status' | 'hacker';

export interface LogLine {
  text: string;
  tone: 'ok' | 'warn' | 'bad' | 'hit';
}

export type ScreenContent =
  | { mode: 'idle' }
  | { mode: 'document'; title: string; highlights: string[]; caption?: string }
  | { mode: 'threats'; items: { key: string; name: string; isNew: boolean }[] }
  | { mode: 'rules'; title: string; rules: string[] }
  | { mode: 'code'; title: string; code: string; mode2?: 'build' | 'rewrite' | 'verify' | string }
  | { mode: 'instruction'; text: string; by?: string }
  | { mode: 'telemetry'; threat: string; missed?: number }
  | { mode: 'checks'; checks: Check[]; recall?: number | null; passed: boolean | null }
  | { mode: 'verdict'; passed: boolean; label: string }
  /** Live web logs (SOC monitoring), newest last. */
  | { mode: 'logs'; title: string; lines: LogLine[]; stat?: string }
  /** A learned detection fired: red alert with the evidence. */
  | { mode: 'alert'; threat: string; detail: string; ip?: string; count?: number }
  /** The red-team laptop: the simulated attack being launched in the lab. */
  | { mode: 'attack'; threat: string; lines: string[]; target?: string }
  /** An attack report being written for email, themed by severity. */
  | { mode: 'report'; title: string; severity: string; lines: string[]; footer: string; done?: boolean };

export type WorldEffect =
  | { type: 'screen'; screen: ScreenId; content: ScreenContent }
  | { type: 'sticky'; key: string; name: string; isNew: boolean }
  | { type: 'tray'; state: 'empty' | 'waiting' | 'approved' | 'rejected' | 'review' }
  | { type: 'rack'; state: 'idle' | 'running' | 'pass' | 'fail' | 'alert' }
  | { type: 'spawn'; prop: PropKind; spot: 'intake' | 'tray' | 'engineerDesk' }
  | { type: 'clearSpawn'; spot: 'intake' | 'tray' | 'engineerDesk' }
  | { type: 'stampMark'; passed: boolean; recall?: number | null }
  | { type: 'attempt'; n: number }
  | { type: 'detections'; delta: number }
  /** The outbox posts an envelope: it flies off (sent) or bounces back (failed). */
  | { type: 'mail'; severity: string; outcome: 'sent' | 'failed' };

export type LookTarget = SpotId | AgentId | 'screen' | 'down' | 'up' | 'camera';

export type Task =
  | { kind: 'goto'; spot: SpotId | Vec2; sit?: boolean; hurry?: boolean }
  | { kind: 'stand' }
  | { kind: 'face'; target: SpotId | AgentId }
  | { kind: 'act'; activity: Activity; duration: number; mood?: Mood; say?: string; look?: LookTarget }
  | { kind: 'say'; text: string; duration?: number; mood?: Mood }
  | { kind: 'hold'; prop: PropKind | null }
  | { kind: 'effect'; effect: WorldEffect; delay?: number }
  | { kind: 'signal'; name: string }
  | { kind: 'await'; name: string; timeout?: number }
  | { kind: 'meet'; other: AgentId }
  | { kind: 'give'; to: AgentId }
  /** Sustained work with natural variation; `open` keeps going until the next beat arrives. */
  | { kind: 'work'; activity: 'type' | 'read' | 'inspect'; duration: number; open: boolean; mood?: Mood };

export interface Plan {
  beatId: string;
  tasks: Partial<Record<AgentId, Task[]>>;
  /** Applied as soon as the beat starts. */
  effects: WorldEffect[];
}

const seat = (a: AgentId) => HOME[a].seat;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const STUB_CODE = `def generate(ctx):
    """Synthetic lab telemetry only."""
    ip = ctx.attacker_ip(0)
    for i in range(ctx.count):
        ...`;

/** A short "work then wrap up" segment, or open-ended work while the step is still live. */
function work(beat: Beat, activity: 'type' | 'read' | 'inspect', duration: number, mood: Mood = 'focused'): Task {
  return { kind: 'work', activity, duration, open: beat.live, mood };
}

function handoff(from: AgentId, to: AgentId, beatId: string, say?: string, reply?: string): Partial<Record<AgentId, Task[]>> {
  const sig = `${beatId}:arrived:${from}`;
  return {
    [from]: [{ kind: 'meet', other: to }, { kind: 'signal', name: sig }, { kind: 'act', activity: 'give', duration: 0.9, mood: 'happy', say }, { kind: 'give', to }],
    [to]: [{ kind: 'await', name: sig, timeout: 25 }, { kind: 'stand' }, { kind: 'face', target: from }, { kind: 'act', activity: 'receive', duration: 0.9, mood: 'neutral' }, ...(reply ? [{ kind: 'say', text: reply, duration: 2.2, mood: 'focused' } as Task] : [])],
  };
}

function merge(...parts: Partial<Record<AgentId, Task[]>>[]): Partial<Record<AgentId, Task[]>> {
  const out: Partial<Record<AgentId, Task[]>> = {};
  for (const p of parts) {
    for (const [k, v] of Object.entries(p) as [AgentId, Task[]][]) out[k] = [...(out[k] ?? []), ...v];
  }
  return out;
}

export function planBeat(beat: Beat, threatName?: string): Plan {
  const d = beat.data;
  const name = threatName ?? beat.threat ?? 'the threat';
  const plan: Plan = { beatId: beat.id, tasks: {}, effects: [] };
  const t = plan.tasks;

  switch (beat.kind) {
    case 'intake':
      plan.effects.push({ type: 'spawn', prop: 'document', spot: 'intake' });
      t.analyst = [
        { kind: 'goto', spot: 'intake' },
        { kind: 'act', activity: 'pickup', duration: 1.0, look: 'intake' },
        { kind: 'effect', effect: { type: 'clearSpawn', spot: 'intake' } },
        { kind: 'hold', prop: 'document' },
        { kind: 'act', activity: 'read', duration: 1.4, mood: 'focused', say: d.document ? `New document: ${clip(d.document, 46)}` : 'New training document' },
        { kind: 'goto', spot: seat('analyst'), sit: true },
      ];
      break;

    case 'read': {
      const doc = d.document ?? 'Training document';
      const screen = (highlights: string[], caption: string): Task => ({
        kind: 'effect',
        effect: { type: 'screen', screen: 'analyst', content: { mode: 'document', title: doc, highlights, caption } },
      });
      switch (d.phase) {
        case 'open':
          t.analyst = [
            { kind: 'goto', spot: seat('analyst'), sit: true },
            { kind: 'hold', prop: 'document' },
            screen(d.pages ? [`${d.pages} pages`] : [], 'Reading the document'),
            { kind: 'say', text: `Reading “${clip(doc, 40)}”`, mood: 'focused' },
            work(beat, 'read', 3.2),
          ];
          break;
        case 'chunk':
          t.analyst = [
            { kind: 'goto', spot: seat('analyst'), sit: true },
            screen(d.headings?.length ? d.headings : [`${d.chunks ?? 0} chunks`], `Splitting into ${d.chunks ?? 0} chunks`),
            { kind: 'hold', prop: null },
            { kind: 'act', activity: 'type', duration: 2.0, mood: 'focused', say: `Split into ${d.chunks ?? 0} chunks` },
            work(beat, 'type', 1.2),
          ];
          break;
        case 'embed':
          t.analyst = [
            { kind: 'goto', spot: seat('analyst'), sit: true },
            {
              kind: 'effect',
              effect: { type: 'screen', screen: 'analyst', content: { mode: 'rules', title: 'Embedding chunks', rules: [`${d.chunks ?? 0} chunks → vectors`, d.model ? `model: ${clip(d.model, 34)}` : 'local model'] } },
            },
            { kind: 'act', activity: 'type', duration: 2.2, mood: 'focused', say: 'Turning passages into vectors' },
            work(beat, 'type', 1.0),
          ];
          break;
        case 'extract':
          t.analyst = [
            { kind: 'goto', spot: seat('analyst'), sit: true },
            screen(d.sample ?? [], `${d.entities ?? 0} entities · ${d.relations ?? 0} relationships`),
            { kind: 'hold', prop: 'magnifier' },
            { kind: 'act', activity: 'inspect', duration: 2.4, mood: 'focused', look: 'screen', say: `Marked ${d.entities ?? 0} entities and ${d.relations ?? 0} links` },
            { kind: 'hold', prop: 'document' },
            work(beat, 'read', 1.0),
          ];
          break;
        case 'graph':
          t.analyst = [
            { kind: 'hold', prop: 'folder' },
            { kind: 'goto', spot: 'bookshelf' },
            { kind: 'act', activity: 'putdown', duration: 1.1, look: 'bookshelf', say: `Graph: +${d.entities ?? 0} nodes, +${d.relations ?? 0} edges` },
            { kind: 'hold', prop: null },
          ];
          break;
        default:
          t.analyst = [
            { kind: 'act', activity: 'nod', duration: 1.0, mood: 'proud', say: 'Indexed. Every agent can cite it now.' },
            { kind: 'goto', spot: seat('analyst'), sit: true },
          ];
      }
      break;
    }

    case 'discover_start':
      t.analyst = [
        { kind: 'goto', spot: seat('analyst'), sit: true },
        { kind: 'effect', effect: { type: 'screen', screen: 'analyst', content: { mode: 'document', title: d.document ?? 'Training document', highlights: [], caption: 'Scanning for attack techniques' } } },
        { kind: 'hold', prop: 'document' },
        { kind: 'say', text: 'Looking for attack techniques…', mood: 'focused' },
        work(beat, 'read', 5),
      ];
      break;

    case 'discover_done': {
      const items = [
        ...(d.newThreats ?? []).map((k) => ({ key: k, name: d.names?.[k] ?? k, isNew: true })),
        ...(d.knownThreats ?? []).map((k) => ({ key: k, name: d.names?.[k] ?? k, isNew: false })),
      ];
      const tasks: Task[] = [
        { kind: 'effect', effect: { type: 'screen', screen: 'analyst', content: { mode: 'threats', items } } },
        { kind: 'hold', prop: null },
      ];
      if (items.length === 0) {
        tasks.push({ kind: 'act', activity: 'shrug', duration: 1.4, mood: 'neutral', say: 'No attack techniques in this one.' });
      } else {
        tasks.push(
          { kind: 'act', activity: 'nod', duration: 0.8, mood: 'surprised', say: items.some((i) => i.isNew) ? 'Found something new!' : 'I know these.' },
          { kind: 'goto', spot: 'whiteboard' },
        );
        for (const item of items.slice(0, 6)) {
          tasks.push(
            { kind: 'act', activity: 'write', duration: 1.8, mood: 'focused', look: 'whiteboard', say: `${item.isNew ? 'New threat' : 'Known'}: ${clip(item.name, 34)}` },
            { kind: 'effect', effect: { type: 'sticky', key: item.key, name: item.name, isNew: item.isNew } },
          );
        }
        tasks.push({ kind: 'signal', name: `${beat.id}:pinned` }, { kind: 'act', activity: 'point', duration: 1.2, mood: 'proud', look: 'detection', say: 'Detection Engineer, these are yours: write detections.' });
        t.detection = [{ kind: 'stand' }, { kind: 'face', target: 'analyst' }, { kind: 'await', name: `${beat.id}:pinned`, timeout: 30 }, { kind: 'act', activity: 'nod', duration: 1.2, look: 'analyst' }, { kind: 'say', text: 'On it. I will validate them against normal traffic.', duration: 2.2, mood: 'focused' }];
      }
      t.analyst = tasks;
      break;
    }

    case 'detect_done': {
      const dets = d.detections ?? [];
      const total = dets.reduce((n, x) => n + (x.count || 0), 0);
      t.detection = [
        { kind: 'goto', spot: 'whiteboardSide' },
        { kind: 'act', activity: 'think', duration: 1.4, mood: 'focused', look: 'whiteboard', say: 'Let me write detections for these.' },
        { kind: 'goto', spot: seat('detection'), sit: true },
        { kind: 'effect', effect: { type: 'screen', screen: 'detection', content: { mode: 'rules', title: 'Validating detections against normal traffic', rules: dets.map((x) => `${x.key}  ×${x.count}`) } } },
        work(beat, 'type', 3.2),
        { kind: 'effect', effect: { type: 'detections', delta: total } },
        { kind: 'act', activity: total ? 'nod' : 'shrug', duration: 1.2, mood: total ? 'proud' : 'worried', say: total ? `${total} detection${total === 1 ? '' : 's'} validated and live` : 'Nothing survived validation' },
      ];
      t.analyst = [{ kind: 'goto', spot: seat('analyst'), sit: true }];
      break;
    }

    case 'handoff':
      plan.tasks = merge(
        { analyst: [{ kind: 'goto', spot: 'whiteboard' }, { kind: 'act', activity: 'pickup', duration: 0.8, look: 'whiteboard' }, { kind: 'hold', prop: 'folder' }] },
        { engineer: [{ kind: 'goto', spot: seat('engineer'), sit: true }] },
        handoff('analyst', 'engineer', beat.id, `${d.targets ?? 1} to emulate. Over to you!`, 'Got it. Writing the emulation code now.'),
        { analyst: [{ kind: 'goto', spot: seat('analyst'), sit: true }] },
      );
      break;

    case 'request': {
      if (d.mode === 'verify') {
        plan.effects.push({ type: 'spawn', prop: 'codeCard', spot: 'tray' }, { type: 'tray', state: 'empty' });
        t.judge = [
          { kind: 'goto', spot: 'tray' },
          { kind: 'act', activity: 'pickup', duration: 0.9, look: 'tray' },
          { kind: 'effect', effect: { type: 'clearSpawn', spot: 'tray' } },
          { kind: 'hold', prop: 'codeCard' },
          { kind: 'say', text: 'Hand-edited code. I verify it as written.', mood: 'focused' },
        ];
      } else {
        plan.effects.push({ type: 'spawn', prop: 'envelope', spot: 'tray' }, { type: 'tray', state: 'empty' });
        t.engineer = [
          { kind: 'goto', spot: 'tray' },
          { kind: 'act', activity: 'pickup', duration: 0.9, look: 'tray' },
          { kind: 'effect', effect: { type: 'clearSpawn', spot: 'tray' } },
          { kind: 'hold', prop: 'envelope' },
          { kind: 'act', activity: 'read', duration: 2.2, mood: 'focused', say: d.instruction ? `Admin: "${clip(d.instruction, 60)}"` : 'Rebuild from scratch.' },
          { kind: 'goto', spot: seat('engineer'), sit: true },
          {
            kind: 'effect',
            effect: { type: 'screen', screen: 'engineer', content: d.instruction ? { mode: 'instruction', text: d.instruction, by: d.by } : { mode: 'code', title: 'Rebuild', code: STUB_CODE } },
          },
        ];
      }
      break;
    }

    case 'emulate_start': {
      if (d.mode === 'verify' && (d.attempt ?? 1) === 1) {
        t.judge = [{ kind: 'goto', spot: seat('judge'), sit: true }, { kind: 'act', activity: 'read', duration: 1.6, mood: 'focused', say: 'Reviewing the edited code' }];
        break;
      }
      const rewrite = d.mode === 'rewrite';
      const retry = (d.attempt ?? 1) > 1;
      plan.effects.push({ type: 'attempt', n: d.attempt ?? 1 });
      const tasks: Task[] = [{ kind: 'goto', spot: seat('engineer'), sit: true }, { kind: 'hold', prop: null }];
      if (rewrite && d.instruction) {
        tasks.push(
          { kind: 'effect', effect: { type: 'screen', screen: 'engineer', content: { mode: 'instruction', text: d.instruction } } },
          { kind: 'act', activity: 'think', duration: 1.6, mood: 'focused', say: 'Gathering the threat profile, detections and last results…' },
        );
      } else if (retry) {
        tasks.push({ kind: 'act', activity: 'think', duration: 1.4, mood: 'worried', say: `Attempt ${d.attempt}: fixing what the Judge flagged` });
      }
      tasks.push(
        { kind: 'effect', effect: { type: 'screen', screen: 'engineer', content: { mode: 'code', title: `${name} · ${rewrite ? 'rewrite' : `attempt ${d.attempt ?? 1}`}`, code: STUB_CODE, mode2: d.mode } } },
        work(beat, 'type', 4.5),
      );
      t.engineer = tasks;
      break;
    }

    case 'emulate_done':
      plan.effects.push({ type: 'screen', screen: 'engineer', content: { mode: 'code', title: `${name} · ${d.lines ?? '?'} lines`, code: d.codePreview || STUB_CODE, mode2: d.mode } });
      plan.tasks = merge(
        { judge: [{ kind: 'goto', spot: seat('judge'), sit: true }] },
        {
          engineer: [
            { kind: 'work', activity: 'type', duration: 1.6, open: false, mood: 'focused' },
            { kind: 'act', activity: 'nod', duration: 0.7, mood: 'happy', say: d.summary ? clip(d.summary, 70) : 'Code ready for the sandbox.' },
            { kind: 'stand' },
            { kind: 'hold', prop: 'codeCard' },
          ],
        },
        handoff('engineer', 'judge', beat.id, 'Please verify this one.', 'On it. Sandbox run, schema, recall, then my verdict.'),
        { engineer: [{ kind: 'goto', spot: seat('engineer'), sit: true }] },
      );
      break;

    case 'emulate_failed':
      t.engineer = [
        { kind: 'goto', spot: seat('engineer'), sit: true },
        { kind: 'act', activity: 'frustrated', duration: 2.2, mood: 'sad', say: clip(d.detail?.replace(/^Attempt \d+: /, '') ?? 'Could not write the code', 70) },
      ];
      break;

    case 'verify_start':
      plan.effects.push({ type: 'screen', screen: 'judge', content: { mode: 'checks', checks: [], passed: null } });
      t.judge = [
        { kind: 'hold', prop: 'codeCard' },
        { kind: 'goto', spot: 'rack' },
        { kind: 'act', activity: 'insert', duration: 1.2, look: 'rack', say: 'Running it in the sandbox…' },
        { kind: 'hold', prop: null },
        { kind: 'effect', effect: { type: 'rack', state: 'running' } },
        { kind: 'effect', effect: { type: 'screen', screen: 'rack', content: { mode: 'telemetry', threat: name } } },
        { kind: 'hold', prop: 'magnifier' },
        work(beat, 'inspect', 4),
        { kind: 'hold', prop: null },
      ];
      break;

    case 'verify_pass':
    case 'verify_fail': {
      const passed = beat.kind === 'verify_pass';
      const checks = d.checks ?? [];
      const label = passed ? 'VERIFIED' : `REJECTED · ${d.failure ?? 'check'}`;
      t.judge = [
        { kind: 'effect', effect: { type: 'rack', state: passed ? 'pass' : 'fail' } },
        { kind: 'goto', spot: seat('judge'), sit: true },
        { kind: 'hold', prop: 'tablet' },
        { kind: 'effect', effect: { type: 'screen', screen: 'judge', content: { mode: 'checks', checks, recall: d.recall, passed } } },
        { kind: 'act', activity: 'read', duration: Math.min(4.5, 1.2 + checks.length * 0.55), mood: 'focused', look: 'screen' },
        { kind: 'hold', prop: 'stamp' },
        { kind: 'act', activity: 'stamp', duration: 1.3, mood: passed ? 'proud' : 'worried' },
        { kind: 'effect', effect: { type: 'stampMark', passed, recall: d.recall } },
        { kind: 'effect', effect: { type: 'screen', screen: 'judge', content: { mode: 'verdict', passed, label } } },
        { kind: 'hold', prop: null },
        passed
          ? { kind: 'act', activity: 'celebrate', duration: 1.4, mood: 'happy', say: `All checks passed${d.recall != null ? ` · ${Math.round(d.recall * 100)}% caught` : ''}` }
          : { kind: 'act', activity: 'shrug', duration: 1.3, mood: 'worried', say: clip(`Rejected at ${d.failure ?? 'a check'}`, 60) },
      ];
      if (!passed && d.failure !== 'detection') {
        t.judge.push({ kind: 'goto', spot: 'engineerStand' }, { kind: 'act', activity: 'talk', duration: 2.0, mood: 'neutral', look: 'engineer', say: clip(d.detail?.split(': ').slice(1).join(': ') || 'Needs another pass', 80) });
        t.engineer = [{ kind: 'goto', spot: seat('engineer'), sit: true }, { kind: 'await', name: `${beat.id}:noop`, timeout: 4.5 }, { kind: 'act', activity: 'frustrated', duration: 1.6, mood: 'sad' }, { kind: 'act', activity: 'think', duration: 1.2, mood: 'focused' }];
      }
      break;
    }

    case 'gave_up':
      t.judge = [
        { kind: 'hold', prop: 'folder' },
        { kind: 'goto', spot: 'tray' },
        { kind: 'act', activity: 'putdown', duration: 1.0, look: 'tray' },
        { kind: 'hold', prop: null },
        { kind: 'effect', effect: { type: 'tray', state: 'review' } },
        { kind: 'act', activity: 'shrug', duration: 1.4, mood: 'worried', say: 'Best attempt saved for your review.' },
      ];
      t.engineer = [{ kind: 'act', activity: 'frustrated', duration: 1.8, mood: 'sad' }];
      break;

    case 'refine_start':
      t.detection = [
        { kind: 'goto', spot: 'rackSide' },
        { kind: 'effect', effect: { type: 'screen', screen: 'rack', content: { mode: 'telemetry', threat: name, missed: d.missed } } },
        { kind: 'act', activity: 'inspect', duration: 2.2, mood: 'surprised', look: 'rack', say: d.missed ? `${d.missed} attack records slipped through!` : 'The attack slipped through.' },
        { kind: 'goto', spot: seat('detection'), sit: true },
        { kind: 'effect', effect: { type: 'screen', screen: 'detection', content: { mode: 'rules', title: `Refining detections for ${name}`, rules: [] } } },
        work(beat, 'type', 3.5),
      ];
      break;

    case 'refine_done':
    case 'refine_failed': {
      const ok = beat.kind === 'refine_done' && (d.added ?? 0) > 0;
      t.detection = [
        { kind: 'goto', spot: seat('detection'), sit: true },
        { kind: 'effect', effect: { type: 'screen', screen: 'detection', content: { mode: 'rules', title: ok ? 'New detections live' : 'Refinement', rules: d.ruleNames ?? [] } } },
        { kind: 'effect', effect: { type: 'detections', delta: d.added ?? 0 } },
        ok
          ? { kind: 'act', activity: 'celebrate', duration: 1.2, mood: 'happy', say: `+${d.added} detection${d.added === 1 ? '' : 's'} live` }
          : { kind: 'act', activity: 'frustrated', duration: 1.6, mood: 'sad', say: 'No new detection this time.' },
      ];
      break;
    }

    case 'awaiting':
      t.judge = [
        { kind: 'hold', prop: 'folder' },
        { kind: 'goto', spot: 'tray' },
        { kind: 'act', activity: 'putdown', duration: 1.0, look: 'tray' },
        { kind: 'hold', prop: null },
        { kind: 'effect', effect: { type: 'tray', state: 'waiting' } },
        { kind: 'act', activity: 'point', duration: 1.4, mood: 'proud', look: 'camera', say: 'Ready. Waiting for your approval.' },
      ];
      t.engineer = [{ kind: 'goto', spot: 'meetingN' }, { kind: 'face', target: 'tray' }];
      t.detection = [{ kind: 'goto', spot: 'meetingW' }, { kind: 'face', target: 'tray' }];
      t.analyst = [{ kind: 'goto', spot: 'meetingE' }, { kind: 'face', target: 'tray' }];
      break;

    case 'approval': {
      const approved = d.decision === 'approved';
      plan.effects.push({ type: 'tray', state: approved ? 'approved' : 'rejected' });
      (['analyst', 'detection', 'engineer', 'judge'] as AgentId[]).forEach((a, i) => {
        t[a] = [
          { kind: 'act', activity: 'idle', duration: 0.2 + i * 0.22 },
          approved
            ? { kind: 'act', activity: 'celebrate', duration: 1.6, mood: 'happy', say: a === 'engineer' ? 'Approved!' : undefined }
            : { kind: 'act', activity: a === 'engineer' ? 'frustrated' : 'shrug', duration: 1.6, mood: 'sad', say: a === 'engineer' ? 'Rejected. Back to the drawing board.' : undefined },
        ];
      });
      break;
    }

    case 'published':
      t.judge = [{ kind: 'act', activity: 'wave', duration: 1.4, mood: 'happy', look: 'camera', say: 'Published to the simulators.' }];
      break;

    case 'failed':
      for (const a of ['analyst', 'detection', 'engineer', 'judge'] as AgentId[]) {
        t[a] = [{ kind: 'act', activity: 'frustrated', duration: 1.6, mood: 'sad', say: a === 'analyst' ? clip(d.detail ?? 'The pipeline failed', 70) : undefined }];
      }
      break;

    case 'note':
      if (beat.agent) t[beat.agent] = [{ kind: 'act', activity: 'talk', duration: 1.6, mood: 'neutral', say: clip(beat.narration, 70) }];
      break;
  }
  return plan;
}

/** Agents who take part in a plan. */
export function planAgents(plan: Plan): AgentId[] {
  return (Object.keys(plan.tasks) as AgentId[]).filter((a) => (plan.tasks[a]?.length ?? 0) > 0);
}
