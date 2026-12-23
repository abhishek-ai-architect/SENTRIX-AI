/**
 * OfficeWorld: the three.js runtime of the Agent Floor.
 *
 *   storyboard beats ──► Director ──► planner ──► per-agent task queues ──► AgentActor ──► Character
 *                          │                                                     │
 *                          ├── world effects (screens, stickies, tray, rack) ◄────┘
 *                          └── ambient life when an agent has nothing to do
 *
 * Modes: "live" follows a running pipeline (and speeds up to catch up when steps arrive faster
 * than they can be acted out), "replay" acts out a finished run from any beat, "rest" shows a
 * run's end state with the agents going about their day.
 */
import * as THREE from 'three';
import { CINE_STEPS, IDLE, TIMING, cineCaption, cineDetail, cineEvent, cineIndex, cineTick, cineTracker, ease, moveSeconds, shotFor, trainingShot, trainingStage, trainingSummary, trainingTracker, type CineEvent, type CineLive, type CineState, type Shot, type TrackerStep } from '../cinema';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { AGENT_ORDER, AGENTS, type AgentId } from '../agents';
import { makeRng } from '../ambient';
import { HOME, RED_TEAM, ROOM, SPOTS } from '../layout';
import { alertPlan, attackScript, dispatchPlan, logLine, paced, socRoutine, standupTurn, type AlertInfo, type DispatchInfo, type SocContext, type SocFacts, type SocLog } from '../soc';
import { planBeat, planAgents, type Activity, type LookTarget, type Mood, type Plan, type ScreenContent, type ScreenId, type WorldEffect } from '../planner';
import { BOARD_TAG, deriveBoard, type Beat, type BeatKind, type BoardState, type BoardThreat } from '../storyboard';
import { AgentActor, type ActorState, type Stage } from './actor';
import { Character } from './character';
import type { Drive } from './poses';
import { NavGrid } from './nav';
import { buildOffice, type OfficeHandle, type StickyTone } from './office';

export type FloorMode = 'live' | 'replay' | 'rest';

export interface AgentSnapshot {
  status: string;
  state: ActorState;
  bubble: string | null;
  ambient: boolean;
}

/** One line of the team channel: what someone said, newest last. */
export interface ChannelLine {
  who: AgentId | 'hacker';
  text: string;
  at: number;
}

export interface SocSnapshot {
  context: SocContext | 'pipeline';
  streaming: boolean;
  alert: (AlertInfo & { at: number }) | null;
  attack: { key: string; name: string; at: number } | null;
  standupSpeaker: AgentId | null;
  /** The attack report being written and emailed (or filed) right now. */
  dispatch: DispatchInfo | null;
}

export interface FloorSnapshot {
  mode: FloorMode;
  soc: SocSnapshot;
  channel: ChannelLine[];
  cursor: number;
  total: number;
  paused: boolean;
  speed: number;
  effectiveSpeed: number;
  agents: Record<AgentId, AgentSnapshot>;
  board: BoardState;
  /** Whether the camera follows attacks and training runs, and the shot it is on. */
  followAttacks: boolean;
  cinema: CinemaSnapshot | null;
}

/** The "Follow" camera's live label: what is happening, what the shot shows, and every step. */
export interface CinemaSnapshot {
  kind: 'attack' | 'training';
  step: string;
  index: number;
  total: number;
  caption: string;
  detail: string;
  steps: TrackerStep[];
}

export interface Story {
  runId: string | null;
  title: string;
  beats: Beat[];
  running: boolean;
  /** Display names for threat keys. */
  names?: Record<string, string>;
}

export type CameraPreset =
  | 'overview'
  | 'desks'
  | 'analyst'
  | 'detection'
  | 'engineer'
  | 'judge'
  | 'board'
  | 'library'
  | 'sandbox'
  | 'approval'
  | 'redteam'
  | 'outbox'
  | 'standup';

export const PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number]; label: string }> = {
  overview: { pos: [9.4, 9.2, 11.4], target: [-0.2, 0.0, 0.1], label: 'Whole office' },
  desks: { pos: [-0.4, 3.6, 2.2], target: [-1.6, 0.9, -3.4], label: 'Back-wall desks' },
  // the three back/left desks mirror their monitor on a wall display above it: frame both, over the agent's head
  analyst: { pos: [-2.75, 1.85, 1.0], target: [-5.9, 1.35, 1.0], label: 'Threat Analyst monitor' },
  detection: { pos: [-3.0, 1.9, -1.3], target: [-3.0, 1.35, -4.4], label: 'Detection Engineer monitor' },
  engineer: { pos: [0.0, 1.9, -1.3], target: [0.0, 1.35, -4.4], label: 'Emulation Engineer monitor' },
  judge: { pos: [5.0, 2.05, 0.75], target: [4.55, 1.05, -1.45], label: 'Judge monitor' },
  board: { pos: [-2.6, 2.0, -1.4], target: [-5.95, 1.35, -2.0], label: 'Threat board' },
  library: { pos: [-2.55, 1.55, 3.3], target: [-5.75, 1.2, 3.2], label: 'Knowledge library' },
  sandbox: { pos: [5.3, 2.2, -0.9], target: [4.95, 1.2, -4.1], label: 'Sandbox racks' },
  approval: { pos: [2.65, 2.0, -1.0], target: [2.6, 1.2, -4.3], label: 'Approval tray' },
  redteam: { pos: [-1.0, 1.95, 6.0], target: [-3.1, 1.05, 3.5], label: 'Red-team attacker' },
  standup: { pos: [3.6, 3.4, 4.6], target: [0.6, 0.6, 1.2], label: 'Meeting table' },
  outbox: { pos: [1.6, 3.0, 5.0], target: [4.8, 0.8, 0.5], label: 'Email outbox' },
};

/** Camera may orbit only on the open side of the cut-away (never behind the two walls). */
const AZIMUTH: [number, number] = [-0.32, 1.78];

const STAGE_OF: Partial<Record<BeatKind, [string, string]>> = {
  intake: ['READ', 'running'],
  discover_start: ['DISCOVER', 'running'],
  discover_done: ['DISCOVER', 'done'],
  detect_done: ['DETECT', 'done'],
  handoff: ['EMULATE', 'running'],
  request: ['EMULATE', 'running'],
  emulate_start: ['EMULATE', 'running'],
  emulate_done: ['EMULATE', 'done'],
  emulate_failed: ['EMULATE', 'failed'],
  verify_start: ['VERIFY', 'running'],
  verify_pass: ['VERIFY', 'done'],
  verify_fail: ['VERIFY', 'failed'],
  gave_up: ['VERIFY', 'failed'],
  refine_start: ['DETECT', 'running'],
  refine_done: ['DETECT', 'done'],
  refine_failed: ['DETECT', 'done'],
  awaiting: ['AWAITING_APPROVAL', 'waiting'],
  approval: ['AWAITING_APPROVAL', 'done'],
  published: ['PUBLISHED', 'done'],
};

function stageStates(beats: Beat[], upto: number): Record<string, string> {
  const out: Record<string, string> = {};
  let last = 'DISCOVER';
  for (const b of beats.slice(0, upto)) {
    if (b.kind === 'read') {
      out.READ = b.data.phase === 'index' ? 'done' : 'running';
      last = 'READ';
      continue;
    }
    if (b.kind === 'detect_done' && out.READ === 'running') out.READ = 'done';
    const s = STAGE_OF[b.kind];
    if (s) {
      out[s[0]] = s[1];
      last = s[0];
      if (b.kind === 'verify_start' || b.kind === 'emulate_start') {
        if (out.VERIFY === 'failed' && s[0] === 'EMULATE') out.VERIFY = 'running';
      }
      if (b.kind === 'approval' && b.data.decision === 'approved') out.PUBLISHED = 'done';
    }
    if (b.kind === 'failed') out[last] = 'failed';
  }
  return out;
}

/** Sticky notes the threat board holds (office.addSticky ignores more). */
const BOARD_NOTES = 12;

export class OfficeWorld {
  private renderer: THREE.WebGLRenderer;
  private labels: CSS2DRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private office: OfficeHandle;
  private actorsById = {} as Record<AgentId, AgentActor>;
  private bubbles = {} as Record<AgentId, { root: HTMLDivElement; bubble: HTMLDivElement; tag: HTMLDivElement; text: string }>;
  private nav = new NavGrid();
  private signals = new Set<string>();
  private rng = makeRng(20261215);
  private timer = new THREE.Timer();
  private raf = 0;
  private time = 0;
  private resizeObs: ResizeObserver;
  private disposed = false;
  private visible = true;
  private io: IntersectionObserver | null = null;

  // director
  private story: Story = { runId: null, title: '', beats: [], running: false };
  private mode: FloorMode = 'rest';
  private cursor = 0;
  private plan: Plan | null = null;
  private planStarted = 0;
  private board: BoardState = deriveBoard([], 0);
  private paused = false;
  private speed = 1;
  private effSpeed = 1;
  private restAt = -1;
  private catalog: BoardThreat[] = [];
  // SOC mode (no pipeline being acted out)
  private socStreaming = false;
  private socLogs: SocLog[] = [];
  private socFacts: SocFacts = { threats: 0, ready: 0, approval: 0, learning: 0, detections: 0, documents: 0 };
  private socScreensAt = -1;
  private alert: (AlertInfo & { at: number }) | null = null;
  private alertUntil = -1;
  private dispatchQueue: DispatchInfo[] = [];
  private dispatching: { info: DispatchInfo; sig: string; until: number } | null = null;
  private lastAlertAt: Record<string, number> = {};
  private lastAlertWall: { name: string; at: number } | null = null;
  private attack: { key: string; name: string; at: number; lastRecord: number } | null = null;
  private standup = { turn: 0, round: 0, speaker: null as AgentId | null, busyUntil: -1 };
  private channel: ChannelLine[] = [];
  private hacker: Character;
  private hackerLabel!: { bubble: HTMLDivElement; text: string; until: number };
  private hackerAct = { t: 0 };
  private catalogSig = '';
  private keys = new Set<string>();
  private raycaster = new THREE.Raycaster();
  private floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  // camera
  private camGoal: { pos: THREE.Vector3; target: THREE.Vector3 } | null = null;
  private follow: AgentId | null = null;
  private followLast = new THREE.Vector3();
  private shakeAmt = 0;
  // attack cinematography: one continuous camera move through the attack (see cinema.ts)
  private followAttacks = true;
  private cine: CineState = IDLE;
  private cineShotKey = '';
  private cineMove: { fromPos: THREE.Vector3; fromTarget: THREE.Vector3; ctrl: THREE.Vector3; ctrlTarget: THREE.Vector3; t: number; dur: number } | null = null;
  private cineHold = 0;
  private cineArrived = false;
  private cineDetailAt = 0;
  /** This attack sequence's requests, for the label. */
  private burst: CineLive = { requests: 0, flagged: 0 };
  /** Reactions held back until the camera shows them (the director's cues), and which cues ran. */
  private heldAlert: AlertInfo | null = null;
  private cueDone = new Set<string>();
  /** Training runs: the shot for the beat being acted out, and whether the user took the camera. */
  private trainingShot: { shot: Shot; key: string } | null = null;
  private trainingByUser = false;
  /** A published run ends with the team celebrating and the camera back on the whole office. */
  private finale: { until: number; caption: string; detail: string } | null = null;
  /** Orbit limits are eased back after a cinematic shot ends outside them (no jump). */
  private limits = { minAz: -0.32, maxAz: 1.78, maxPolar: 1.38 };
  private hovered: AgentId | null = null;
  private selected: AgentId | null = null;
  private snapAcc = 0;
  private lastSnap = '';

  constructor(
    private container: HTMLElement,
    private callbacks: { onSnapshot?: (s: FloorSnapshot) => void; onSelect?: (a: AgentId | null) => void } = {},
  ) {
    const w = container.clientWidth || 800;
    const h = container.clientHeight || 600;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.outline = 'none';
    container.appendChild(this.renderer.domElement);

    this.labels = new CSS2DRenderer();
    this.labels.setSize(w, h);
    Object.assign(this.labels.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none' });
    container.appendChild(this.labels.domElement);

    this.scene.background = new THREE.Color('#10141f');
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.5;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight('#fff6e8', '#4d5675', 0.85);
    const sun = new THREE.DirectionalLight('#fff1dc', 2.3);
    sun.position.set(7, 13, 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -9;
    sc.right = 9;
    sc.top = 9;
    sc.bottom = -9;
    sc.near = 1;
    sc.far = 40;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.025;
    sun.shadow.radius = 4;
    const fill = new THREE.DirectionalLight('#cfe0ff', 0.55);
    fill.position.set(-9, 6, 7);
    const windowGlow = new THREE.PointLight('#ffe9c4', 2.2, 7, 2);
    windowGlow.position.set(-1.5, 1.7, -3.8);
    this.scene.add(hemi, sun, fill, windowGlow);

    this.camera = new THREE.PerspectiveCamera(30, w / h, 0.1, 120);
    this.camera.position.set(...PRESETS.overview.pos);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(...PRESETS.overview.target);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 1.2;
    this.controls.maxDistance = 26;
    this.controls.maxPolarAngle = 1.38;
    this.controls.minPolarAngle = 0.15;
    this.controls.minAzimuthAngle = AZIMUTH[0];
    this.controls.maxAzimuthAngle = AZIMUTH[1];
    // move freely: scroll zooms toward the cursor, right-drag / Shift+drag slides along the floor
    this.controls.zoomToCursor = true;
    this.controls.screenSpacePanning = false;
    this.controls.panSpeed = 1.1;
    this.bindMovement();
    this.controls.addEventListener('start', () => {
      this.camGoal = null;
      this.stopCinema();
    });

    this.office = buildOffice();
    this.scene.add(this.office.group);

    const stage: Stage = {
      nav: this.nav,
      actor: (id) => this.actorsById[id],
      actors: () => AGENT_ORDER.map((id) => this.actorsById[id]),
      lookPoint: (t, self) => this.lookPoint(t, self),
      applyEffect: (e) => this.applyEffect(e),
      signals: this.signals,
      setChair: (a, occ) => this.office.setChair(a, occ),
      shake: (amt) => (this.shakeAmt = Math.max(this.shakeAmt, amt)),
    };
    for (const id of AGENT_ORDER) {
      const ch = new Character(id);
      this.scene.add(ch.root);
      const actor = new AgentActor(id, ch, stage, makeRng(id.length * 7919 + 13));
      this.actorsById[id] = actor;
      actor.teleport(HOME[id].seat, true);
      this.makeLabel(id, ch);
    }
    this.hacker = new Character('hacker');
    this.hacker.root.position.set(RED_TEAM.seat[0], 0, RED_TEAM.seat[1] - 0.06);
    this.hacker.root.rotation.y = 0;
    this.scene.add(this.hacker.root);
    this.makeHackerLabel();

    this.renderer.domElement.addEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.onPointerUp);
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(container);
    if ('IntersectionObserver' in window) {
      this.io = new IntersectionObserver((entries) => (this.visible = entries.some((e) => e.isIntersecting)));
      this.io.observe(container);
    }
    this.refreshStatus();
    this.loop();
    (window as unknown as { __agentFloor?: OfficeWorld }).__agentFloor = this;
  }

  // ------------------------------------------------------------------ public API
  setStory(story: Story) {
    const sameRun = story.runId === this.story.runId;
    const prevLen = this.story.beats.length;
    this.story = story;
    if (!sameRun) {
      this.signals.clear();
      if (story.running && story.beats.length) {
        this.mode = 'live';
        this.jumpTo(Math.max(0, story.beats.length - 2), 'live');
      } else {
        this.showEnd();
      }
      return;
    }
    // same run: new steps arrived or the live step completed
    if (this.mode === 'rest' && story.beats.length > prevLen && prevLen > 0) {
      // new steps for this run: more training, or an administrator's approval after it (then "published")
      this.mode = 'live';
      this.restAt = -1;
      this.cursor = Math.min(prevLen, story.beats.length - 1);
      this.plan = null;
    }
    const cur = story.beats[this.cursor];
    if (this.plan && cur && !cur.live) for (const a of AGENT_ORDER) if (this.actorsById[a].inOpenWork) this.actorsById[a].endOpenWork();
    if (this.mode === 'rest') this.applyBoard(deriveBoard(story.beats, story.beats.length));
    this.refreshStatus();
  }

  /** Act the story out from `index`. */
  replay(index = 0) {
    if (!this.story.beats.length) return;
    this.jumpTo(Math.max(0, Math.min(index, this.story.beats.length - 1)), this.story.running && index >= this.story.beats.length - 2 ? 'live' : 'replay');
  }

  /** Back to live (for a running pipeline) or the end state. */
  goLive() {
    if (this.story.running) this.jumpTo(Math.max(0, this.story.beats.length - 2), 'live');
    else this.showEnd();
  }

  setPaused(p: boolean) {
    this.paused = p;
    this.emit(true);
  }

  setSpeed(s: number) {
    this.speed = s;
    this.emit(true);
  }

  select(agent: AgentId | null, followIt = true) {
    if (agent && followIt) this.stopCinema();
    this.selected = agent;
    for (const id of AGENT_ORDER) this.bubbles[id].tag.style.outline = id === agent ? `2px solid ${AGENTS[id].css}` : 'none';
    if (agent && followIt) {
      this.follow = agent;
      const a = this.actorsById[agent];
      const target = new THREE.Vector3(a.pos.x, 0.8, a.pos.y);
      const dir = this.camera.position.clone().sub(this.controls.target).normalize();
      this.camGoal = { pos: target.clone().add(dir.multiplyScalar(4.2)).setY(Math.max(2.2, target.y + 2.0)), target };
      this.followLast.copy(target);
    } else if (!agent) {
      this.follow = null;
    }
  }

  /** Point the camera somewhere specific (used by tests and screenshots). */
  view(pos: [number, number, number], target: [number, number, number]) {
    this.stopCinema();
    this.follow = null;
    this.camGoal = null;
    this.camera.position.set(...pos);
    this.controls.target.set(...target);
  }

  actorPosition(id: AgentId): [number, number, number] {
    const a = this.actorsById[id];
    return [a.pos.x, a.seated ? 1.0 : 1.15, a.pos.y];
  }

  /** Hold an agent in a pose at a spot (screenshots and visual checks). */
  stagePose(id: AgentId, spot: keyof typeof SPOTS, activity: Activity, mood: Mood = 'neutral', heading?: number) {
    const a = this.actorsById[id];
    a.teleport(spot, false);
    if (heading !== undefined) a.heading = heading;
    a.enqueue([{ kind: 'act', activity, duration: 600, mood }]);
  }

  /** Face a camera towards an agent's face. */
  portrait(id: AgentId, dist = 2.2) {
    const a = this.actorsById[id];
    const y = a.seated ? 0.95 : 1.1;
    this.view([a.pos.x + Math.sin(a.heading) * dist, y + 0.35, a.pos.y + Math.cos(a.heading) * dist], [a.pos.x, y, a.pos.y]);
  }

  camera3(preset: CameraPreset) {
    this.stopCinema();
    this.follow = null;
    const p = PRESETS[preset];
    this.camGoal = { pos: new THREE.Vector3(...p.pos), target: new THREE.Vector3(...p.target) };
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObs.disconnect();
    this.io?.disconnect();
    this.renderer.domElement.removeEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.removeEventListener('pointerup', this.onPointerUp);
    this.controls.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
      for (const x of mats) {
        for (const v of Object.values(x)) if (v instanceof THREE.Texture) v.dispose();
        x.dispose();
      }
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labels.domElement.remove();
  }

  // ------------------------------------------------------------------ director
  private showEnd() {
    const n = this.story.beats.length;
    this.mode = 'rest';
    this.trainingShot = null;
    this.resetWorld(n);
    this.cursor = n;
    this.plan = null;
    this.emit(true);
  }

  private jumpTo(index: number, mode: FloorMode) {
    this.mode = mode;
    this.trainingByUser = false;
    this.trainingShot = null;
    this.resetWorld(index);
    this.cursor = index;
    this.plan = null;
    this.restAt = -1;
    this.emit(true);
  }

  /** Put the office in the state it had just before beat `index`. */
  private resetWorld(index: number) {
    const beats = this.story.beats;
    this.signals.clear();
    this.office.clearStickies();
    this.office.clearStamps();
    this.office.clearSpawn('intake');
    this.office.clearSpawn('engineerDesk');
    const board = deriveBoard(beats, index);
    this.office.setTray(board.tray);
    this.office.setRack('idle');
    // the last thing each screen showed
    const screens: Partial<Record<ScreenId, ScreenContent>> = {};
    for (const b of beats.slice(0, index)) {
      const plan = planBeat(b, this.nameOf(b.threat));
      const all: WorldEffect[] = [...plan.effects, ...Object.values(plan.tasks).flatMap((ts) => (ts ?? []).filter((t) => t.kind === 'effect').map((t) => (t as { effect: WorldEffect }).effect))];
      for (const e of all) if (e.type === 'screen') screens[e.screen] = e.content;
    }
    for (const id of ['analyst', 'detection', 'engineer', 'judge', 'rack'] as const) this.office.screens[id].set(screens[id] ?? { mode: 'idle' });
    this.socScreensAt = -1;
    if (board.verdict !== 'none') this.office.stampMark(board.verdict === 'pass');
    this.applyBoard(board);
    this.renderStickies();
    for (const id of AGENT_ORDER) {
      const a = this.actorsById[id];
      a.teleport(HOME[id].seat, true);
      a.ambient = false;
      a.lastAmbient = null;
    }
    if (board.tray === 'waiting') {
      this.actorsById.judge.teleport('tray', false);
    }
  }

  /**
   * The threat board lists every threat SENTRIX has learned, tagged with where it stands (ready to
   * simulate, needs approval, learning). Threats this run discovers are left off until the
   * analyst pins them, so the live story still shows them arriving.
   */
  setCatalog(items: BoardThreat[]) {
    const sig = items.map((t) => `${t.key}:${t.status}`).join();
    if (sig === this.catalogSig) return;
    this.catalogSig = sig;
    this.catalog = items;
    this.renderStickies();
  }

  private stickyLook(key: string, isNew: boolean): { tone: StickyTone; tag: string } {
    const known = this.catalog.find((t) => t.key === key);
    if (known && known.status !== 'learning') return { tone: known.status, tag: BOARD_TAG[known.status] };
    return isNew ? { tone: 'new', tag: 'NEW' } : known ? { tone: 'learning', tag: BOARD_TAG.learning } : { tone: 'known', tag: 'KNOWN' };
  }

  private renderStickies() {
    this.office.clearStickies();
    const pinned = new Set(this.board.stickies.map((s) => s.key));
    const comingUp = new Set(this.story.beats.flatMap((b) => (b.kind === 'discover_done' ? b.data.newThreats ?? [] : [])));
    for (const s of this.board.stickies) {
      const look = this.stickyLook(s.key, s.isNew);
      this.office.addSticky(s.key, s.name, look.tone, look.tag, true);
    }
    // The board holds 12 notes: this run's threats first, then the ones needing approval, then the
    // ones ready to simulate. When the catalogue outgrows the board, the last note counts the rest.
    const rank = { approval: 0, ready: 1, learning: 2 } as const;
    const rest = this.catalog.filter((t) => !pinned.has(t.key) && !comingUp.has(t.key)).sort((a, b) => rank[a.status] - rank[b.status]);
    const room = Math.max(0, BOARD_NOTES - this.board.stickies.length);
    const fits = rest.length <= room ? rest : rest.slice(0, Math.max(0, room - 1));
    for (const t of fits) this.office.addSticky(t.key, t.name, t.status, BOARD_TAG[t.status], true);
    if (fits.length < rest.length) {
      this.office.addSticky('__more', `+${rest.length - fits.length} more threats`, 'known', 'SEE DETECTIONS', true);
    }
  }

  private applyBoard(board: BoardState) {
    this.board = board;
    this.refreshStatus();
  }

  private refreshStatus() {
    const n = this.mode === 'rest' ? this.story.beats.length : Math.min(this.story.beats.length, this.cursor + 1);
    const live = this.mode === 'live' && this.story.running;
    this.office.status.set(this.story.title || 'No training running', this.board, stageStates(this.story.beats, n), live);
  }

  private nameOf(key: string | null): string | undefined {
    if (!key) return undefined;
    return this.story.names?.[key] ?? key;
  }

  private startBeat(i: number) {
    const beat = this.story.beats[i];
    this.cursor = i;
    this.board = deriveBoard(this.story.beats, i);
    const plan = planBeat(beat, this.nameOf(beat.threat));
    this.plan = plan;
    this.planStarted = this.time;
    for (const e of plan.effects) this.applyEffect(e);
    const involved = planAgents(plan);
    for (const id of AGENT_ORDER) {
      const a = this.actorsById[id];
      if (involved.includes(id)) {
        if (a.ambient || a.inOpenWork) a.clear();
        a.enqueue(plan.tasks[id] ?? []);
      } else if (a.inOpenWork) {
        a.endOpenWork();
      }
    }
    this.refreshStatus();
    // the Follow camera frames whoever acts the beat out (unless the user took the camera this run)
    if (this.followAttacks && !this.trainingByUser) {
      this.trainingShot = { shot: trainingShot(beat), key: `beat:${i}` };
      this.follow = null;
      this.camGoal = null;
    }
    this.emit(true);
  }

  /** The run is published: the team celebrates and the camera returns to the whole office. */
  private startFinale() {
    const { caption, detail } = trainingSummary(this.story.beats);
    // real seconds, whatever the playback speed, so the summary can be read
    this.finale = { until: performance.now() + 9000, caption, detail };
    const lines: Partial<Record<AgentId, string>> = { judge: 'Training complete. Published to the simulators.', analyst: 'New threats are on the board.' };
    AGENT_ORDER.forEach((id, i) => {
      const a = this.actorsById[id];
      if (a.ambient) a.clear();
      a.enqueue([
        { kind: 'act', activity: 'idle', duration: 0.3 + i * 0.25 },
        { kind: 'act', activity: 'celebrate', duration: 2.2, mood: 'happy', look: 'camera', say: lines[id] },
      ]);
    });
    if (this.followAttacks && this.cine.step === null) {
      this.trainingShot = { shot: { kind: 'fixed', pos: [...PRESETS.overview.pos], target: [...PRESETS.overview.target] }, key: 'finale' };
      this.follow = null;
      this.camGoal = null;
    }
    this.pushChannel('judge', `${caption}: ${detail}.`);
    this.emit(true);
  }

  private direct() {
    if (this.finale && performance.now() > this.finale.until) {
      this.finale = null;
      this.trainingShot = null;
      this.emit(true);
    }
    const beats = this.story.beats;
    if (this.mode !== 'rest') {
      if (!this.plan && this.cursor < beats.length) this.startBeat(this.cursor);
      else if (this.plan) {
        const involved = planAgents(this.plan);
        const settled = involved.every((id) => this.actorsById[id].settled) || this.time - this.planStarted > 60;
        const minTime = this.time - this.planStarted > 0.6;
        if (settled && minTime) {
          if (this.cursor + 1 < beats.length) {
            this.startBeat(this.cursor + 1);
          } else if (!(this.mode === 'live' && this.story.running)) {
            // story told: settle into the end state
            if (this.restAt < 0) this.restAt = this.time + 2.5;
            if (this.time > this.restAt) {
              const published = beats[beats.length - 1]?.kind === 'published';
              this.mode = 'rest';
              this.trainingShot = null;
              this.trainingByUser = false;
              if (published) this.startFinale();
              this.cursor = beats.length;
              this.plan = null;
              this.board = deriveBoard(beats, beats.length);
              this.refreshStatus();
              this.emit(true);
            }
          }
        }
      }
    }
    // live catch-up: act faster when steps arrive faster than they can be shown
    const backlog = this.mode === 'live' ? beats.length - 1 - this.cursor : 0;
    this.effSpeed = this.speed * (backlog >= 4 ? 3 : backlog >= 2 ? 2 : backlog >= 1 ? 1.4 : 1);
    this.socLife();
  }

  // ------------------------------------------------------------------ SOC mode
  /** The live log stream: whether traffic is flowing. */
  setSocStreaming(streaming: boolean) {
    if (streaming === this.socStreaming) return;
    this.socStreaming = streaming;
    this.emit(true);
  }

  /** What the team knows, for the stand-up briefing. */
  setSocFacts(f: SocFacts) {
    this.socFacts = f;
  }

  /** Label the library shelves with the knowledge documents. */
  setLibrary(docs: { title: string; status: string }[]) {
    this.office.setLibrary(docs);
  }

  /** New web-log records from the live stream. */
  pushLogs(logs: SocLog[]) {
    if (!logs.length) return;
    this.socLogs = this.socLogs.concat(logs).slice(-60);
    const attackRec = [...logs].reverse().find((l) => l.attack);
    if (attackRec?.attack) {
      if (!this.attack || this.attack.key !== attackRec.attack.key) this.startAttack(attackRec.attack.key, attackRec.attack.name, false);
      else if (this.time - this.attack.lastRecord > 5) {
        // a new burst
        this.cineFeed({ type: 'attack', threat: attackRec.attack.name, key: attackRec.attack.key });
      }
      if (this.attack) this.attack.lastRecord = this.time;
    }
    // what the attack label reports: this sequence's attack requests and how many were flagged
    for (const l of logs) {
      if (!l.attack) continue;
      this.burst.requests += 1;
      if (l.detected.length) this.burst.flagged += 1;
      this.burst.last = `${l.method} ${l.path.length > 34 ? `${l.path.slice(0, 33)}…` : l.path} → ${l.status} from ${l.ip}`;
    }
    // learned detections that fired: one alert per threat and source, at most every 15 s
    const hits = new Map<string, { log: SocLog; count: number }>();
    for (const l of logs) {
      for (const d of l.detected) {
        const k = `${d.key}|${l.ip}`;
        const h = hits.get(k);
        if (h) h.count += 1;
        else hits.set(k, { log: l, count: 1 });
      }
    }
    for (const [k, h] of hits) {
      const det = h.log.detected[0];
      if (this.time - (this.lastAlertAt[k] ?? -99) < 15) continue;
      this.lastAlertAt[k] = this.time;
      this.raiseAlert({ key: det.key, name: det.name, ip: h.log.ip, count: h.count, confidence: det.confidence, simulated: !!h.log.attack });
      break;
    }
  }

  /**
   * The notification service prepared an attack report (and emailed it, or filed it when email is off):
   * the Threat Analyst writes it on screen and posts it at the outbox. Queued behind any alert reaction.
   */
  dispatch(d: DispatchInfo) {
    if (this.dispatchQueue.some((q) => q.id === d.id) || this.dispatching?.info.id === d.id) return;
    this.dispatchQueue = [...this.dispatchQueue, d].slice(-4);
    // the camera learns about the report now; the office acts it out when the camera gets to it
    this.cineFeed({ type: 'dispatch', outcome: d.outcome, severity: d.severity, incident: d.incident, recipients: d.recipients, errorKind: d.errorKind });
    this.emit(true);
  }

  /** While the camera follows an attack, the report waits until the camera is on the analyst's screen. */
  private cinemaHoldsDispatch(): boolean {
    const st = this.cine.step;
    if (st === null) return false;
    if (st === 'attack' || st === 'logs' || st === 'detect' || st === 'alert' || st === 'triage') return true;
    return st === 'report' && !this.cueDone.has('report');
  }

  private runDispatch() {
    if (this.dispatching) {
      const sig = this.dispatching.sig;
      // the director's go: the Judge reviews, and posts the envelope, once the camera is there to film it
      const unfilmed = this.cine.step === null || this.mode !== 'rest';
      if (unfilmed || this.cueDone.has('review')) this.signals.add(`${sig}:review`);
      if (unfilmed || this.cueDone.has('email')) this.signals.add(`${sig}:post`);
      if (this.signals.has(`${this.dispatching.sig}:ready`)) this.cineFeed({ type: 'reportReady' });
      if (this.signals.has(`${this.dispatching.sig}:stamped`)) this.cineFeed({ type: 'stamped' });
      if (this.signals.has(this.dispatching.sig)) this.cineFeed({ type: 'mailed' });
      const done = this.signals.has(this.dispatching.sig) && !this.actorsById.analyst.busy && !this.actorsById.judge.busy;
      if (this.time > this.dispatching.until || done) {
        for (const x of ['', ':ready', ':stamped', ':review', ':post']) this.signals.delete(`${this.dispatching.sig}${x}`);
        this.dispatching = null;
        this.emit(true);
      }
      return;
    }
    if (!this.dispatchQueue.length || this.cinemaHoldsDispatch()) return;
    const filming = this.cine.step !== null;
    if (!filming && this.alert && this.time < this.alertUntil) return;
    const d = this.dispatchQueue[0];
    this.dispatchQueue = this.dispatchQueue.slice(1);
    this.cineFeed({ type: 'dispatch', outcome: d.outcome, severity: d.severity, incident: d.incident, recipients: d.recipients, errorKind: d.errorKind });
    if (this.mode !== 'rest') {
      this.cineFeed({ type: 'reportReady' });
      this.cineFeed({ type: 'stamped' });
      this.cineFeed({ type: 'mailed' });
      // a pipeline owns the agents: the outbox still posts, and the channel says so
      if (d.outcome !== 'FILED') this.office.mail(d.severity, d.outcome === 'SENT' ? 'sent' : 'failed');
      this.pushChannel('analyst', d.outcome === 'SENT' ? `Emailed the ${d.severity} report: ${d.threat}` : d.outcome === 'FAILED' ? `Email for ${d.threat} bounced` : `Filed the ${d.severity} report: ${d.threat}`);
      return;
    }
    const plan = dispatchPlan(d);
    for (const e of plan.effects) this.applyEffect(e);
    for (const id of AGENT_ORDER) {
      const tasks = plan.tasks[id];
      if (!tasks) continue;
      const a = this.actorsById[id];
      a.clear();
      // filmed: a little slower, so the report and the Judge's review can be read
      a.enqueue(filming ? paced(tasks, 1.35) : tasks);
      a.ambientLabel = plan.label;
    }
    this.dispatching = { info: d, sig: `dispatch:${d.id}`, until: this.time + (filming ? 60 : 40) };
    this.pushChannel('analyst', plan.label);
    this.emit(true);
  }

  /** Follow attacks and training runs with the camera (on by default). Turning it off ends the current shot. */
  setFollowAttacks(on: boolean) {
    this.followAttacks = on;
    if (!on) this.stopCinema();
    else this.trainingByUser = false;
    this.emit(true);
  }

  /**
   * Hand the camera back to the user, where it is now. Reactions held back for the camera play out at
   * once. Later attacks (and the next training run) are followed again.
   */
  stopCinema() {
    if (this.finale) {
      this.finale = null;
      this.trainingShot = null;
      this.cineShotKey = '';
      this.emit(true);
    }
    const filmingTraining = !!this.trainingShot && this.mode !== 'rest';
    if (this.cine.step === null && !filmingTraining) return;
    if (this.cine.step !== null) {
      this.cine = cineEvent(this.cine, { type: 'stop' }, this.time);
      this.releaseHeld();
    }
    if (filmingTraining) this.trainingByUser = true;
    this.trainingShot = null;
    this.cineMove = null;
    this.cineShotKey = '';
    this.relaxLimits();
    this.emit(true);
  }

  /** Play the alert reaction now (the camera stopped following, or the shot went past it). */
  private releaseHeld() {
    if (this.heldAlert) {
      const a = this.heldAlert;
      this.heldAlert = null;
      this.cueDone.add('detect');
      this.cueDone.add('alert');
      this.playAlert(a, false);
    }
  }

  /** The director's cues: what the office acts out when the camera arrives on a step's shot. */
  private cue(step: string) {
    if (this.cueDone.has(step)) return;
    this.cueDone.add(step);
    if (step === 'detect' && this.heldAlert) {
      // the detection monitor turns red while the camera looks at it
      for (const e of alertPlan(this.heldAlert).effects) this.applyEffect(e);
      this.alertUntil = this.time + 30;
    } else if (step === 'alert' && this.heldAlert) {
      const a = this.heldAlert;
      this.heldAlert = null;
      this.playAlert(a, true);
    } else if (step === 'report') {
      this.runDispatch();
    }
  }

  private cineFeed(e: CineEvent) {
    if (!this.followAttacks && e.type === 'attack') return;
    const before = this.cine.step;
    this.cine = cineEvent(this.cine, e, this.time);
    if (this.cine.step !== before) this.onCineStep(before);
  }

  private onCineStep(before: string | null) {
    if (before === null && this.cine.step !== null) {
      // a new sequence
      this.cueDone.clear();
      this.burst = { requests: 0, flagged: 0 };
    }
    if (this.cine.step === null) {
      this.releaseHeld();
      this.relaxLimits();
    }
    this.follow = null;
    this.camGoal = null;
    this.emit(true);
  }

  /** Backdrop behind the office (follows the app's light / dark theme). */
  setBackground(color: string) {
    (this.scene.background as THREE.Color).set(color);
  }

  /** The red-team attacker launches a simulated attack (synthetic lab telemetry only). */
  simulate(key: string, name: string) {
    this.startAttack(key, name, true);
  }

  private startAttack(key: string, name: string, fromHere: boolean) {
    this.attack = { key, name, at: this.time, lastRecord: this.time };
    this.cineFeed({ type: 'attack', threat: name, key });
    this.office.screens.hacker.set({ mode: 'attack', threat: name, lines: attackScript(name, key), target: 'lab web tier' });
    this.office.setRedTeam(true);
    this.hackerSay(fromHere ? `Launching ${name} against the lab…` : `Running ${name} in the lab`, 4.5);
    this.emit(true);
  }

  private stopAttack() {
    this.attack = null;
    if (this.mode === 'rest') this.office.screens.rack.set({ mode: 'idle' });
    this.office.setRedTeam(false);
    this.office.screens.hacker.set({ mode: 'idle' });
    this.emit(true);
  }

  private raiseAlert(a: AlertInfo) {
    this.cineFeed({ type: 'alert', threat: a.name, ip: a.ip, count: a.count, confidence: a.confidence });
    this.alert = { ...a, at: Date.now() };
    this.lastAlertWall = { name: a.name, at: Date.now() };
    if (this.cine.step !== null && this.mode === 'rest' && !this.cueDone.has('alert')) {
      // the camera is following this attack: the team reacts when the camera gets to the detection
      if (!this.heldAlert) this.heldAlert = a;
      this.alertUntil = this.time + 60;
      this.emit(true);
      return;
    }
    if (this.cine.step !== null && this.mode === 'rest') {
      // the filmed team already reacted to this attack: a repeat hit only refreshes the alert
      this.alertUntil = Math.max(this.alertUntil, this.time + 14);
      this.emit(true);
      return;
    }
    this.playAlert(a, false);
  }

  private playAlert(a: AlertInfo, filmed: boolean) {
    this.alertUntil = this.time + (filmed ? 18 : 14);
    const plan = alertPlan(a);
    if (this.mode !== 'rest') {
      // a pipeline is being acted out: keep its screens, but the rack still flashes red
      this.office.setRack('alert');
      this.pushChannel('detection', `Alert: ${a.name} from ${a.ip} (pipeline continues)`);
      this.emit(true);
      return;
    }
    for (const e of plan.effects) this.applyEffect(e);
    // a report being written and posted is finished first: those agents keep their tasks
    const busyWithReport: AgentId[] = this.dispatching ? ['analyst', 'judge'] : [];
    for (const id of AGENT_ORDER) {
      const a2 = this.actorsById[id];
      const tasks = plan.tasks[id];
      if (!tasks || busyWithReport.includes(id)) continue;
      a2.clear();
      a2.enqueue(filmed ? paced(tasks, 1.3) : tasks);
    }
    this.standup.busyUntil = -1;
    this.standup.speaker = null;
    if (a.simulated && this.attack) this.hackerSay('Caught already…', 3);
    this.emit(true);
  }

  private socContext(): SocContext | 'pipeline' {
    if (this.mode !== 'rest') return 'pipeline';
    if (this.board.tray === 'waiting') return 'waiting';
    return this.socStreaming || this.attack ? 'monitoring' : 'standup';
  }

  /** Free agents follow their standing duties: no random walks around the office. */
  private socLife() {
    this.runDispatch();
    // the team is celebrating a published training run: daily duties resume after it
    if (this.finale) return;
    const ctx = this.socContext();
    const involved = this.plan ? planAgents(this.plan) : [];
    if (this.attack && this.time - this.attack.lastRecord > 25) this.stopAttack();
    if (this.alert && this.time > this.alertUntil) {
      this.alert = null;
      this.emit(true);
    }
    const free = AGENT_ORDER.filter((id) => {
      const a = this.actorsById[id];
      return !a.busy && !(this.mode !== 'rest' && involved.includes(id) && !a.settled);
    });
    if (ctx === 'standup' && !this.alert) {
      this.renderSocScreens();
      // everyone at the table, one speaker at a time
      if (free.length === AGENT_ORDER.length && this.time > this.standup.busyUntil) {
        const last = this.lastAlertWall;
        const turn = standupTurn(this.standup.turn, { ...this.socFacts, lastAlert: last && Date.now() - last.at < 3_600_000 ? { name: last.name, ago: (Date.now() - last.at) / 1000 } : null }, this.standup.round);
        // the agenda is rebuilt from the latest facts each round, so the meeting moves on
        this.standup.turn += 1;
        if (this.standup.turn >= turn.agendaLength) {
          this.standup.turn = 0;
          this.standup.round += 1;
        }
        this.standup.speaker = turn.speaker;
        this.standup.busyUntil = this.time + 0.8;
        for (const id of AGENT_ORDER) {
          const a = this.actorsById[id];
          a.enqueue(turn.tasks[id], true);
          a.ambientLabel = id === turn.speaker ? 'Briefing the team at the stand-up' : `Listening to ${AGENTS[turn.speaker].name}`;
        }
        this.emit(true);
      }
      return;
    }
    this.standup.speaker = null;
    const sub: SocContext = ctx === 'pipeline' ? 'between' : ctx;
    const waitingFor = this.plan && involved.length ? involved.map((id) => AGENTS[id].name).join(' and ') : undefined;
    for (const id of free) {
      const a = this.actorsById[id];
      if (a.idleFor < 0.4) continue;
      const r = socRoutine(id, sub, waitingFor && !involved.includes(id) ? waitingFor : undefined);
      a.enqueue(r.tasks, true);
      a.ambientLabel = r.label;
    }
    if (ctx === 'monitoring' || ctx === 'waiting') this.renderSocScreens();
  }

  /** The agents' monitors follow the live stream while no pipeline owns them. */
  private renderSocScreens() {
    if (this.time - this.socScreensAt < 0.6) return;
    this.socScreensAt = this.time;
    const logs = this.socLogs;
    const alerting = this.alert && this.time < this.alertUntil - 6 && !(this.heldAlert && !this.cueDone.has('detect'));
    const lines = logs.slice(-18).map(logLine);
    const hits = logs.filter((l) => l.detected.length);
    const attacks = logs.filter((l) => l.attack);
    const s = this.office.screens;
    // while a report is written and reviewed, the analyst's and Judge's screens show it, not the log feed
    const reporting = !!this.dispatching;
    if (!reporting && (!alerting || s.analyst.mode !== 'alert')) s.analyst.set({ mode: 'logs', title: 'Live traffic', lines, stat: `${logs.length} recent · ${hits.length} flagged` });
    if (!alerting) s.detection.set({ mode: 'logs', title: 'Learned detections', lines: hits.length ? hits.slice(-14).map(logLine) : [{ text: 'no detections fired · watching every request', tone: 'ok' }], stat: `${this.socFacts.detections} live detections` });
    s.engineer.set({ mode: 'logs', title: 'Simulated attack telemetry', lines: attacks.length ? attacks.slice(-14).map(logLine) : [{ text: 'no simulation running · pick a threat to simulate', tone: 'ok' }], stat: this.attack ? `red team: ${this.attack.name}` : `${this.socFacts.ready} emulations ready` });
    // the web server's access log on the rack display while an attack hits it (the cinematic "server" shot)
    if (this.attack) {
      s.rack.set({ mode: 'logs', title: 'shop.sentrix.lab · access log', lines: logs.slice(-12).map(logLine), stat: `${attacks.length} attack requests · ${hits.length} flagged` });
    }
    if (!reporting) s.judge.set({ mode: 'logs', title: 'Alert review queue', lines: hits.length ? hits.slice(-10).map((l) => ({ text: `${l.time.slice(11, 19)} ${l.detected[0].name} · ${l.ip} · ${Math.round(l.detected[0].confidence * 100)}%`, tone: 'warn' as const })) : [{ text: 'queue empty · responses need human approval', tone: 'ok' }] });
  }

  private pushChannel(who: AgentId | 'hacker', text: string) {
    const last = this.channel[this.channel.length - 1];
    if (last && last.who === who && last.text === text) return;
    this.channel = [...this.channel, { who, text, at: Date.now() }].slice(-40);
    this.emit(true);
  }

  private hackerSay(text: string, secs: number) {
    this.hackerLabel.text = text;
    this.hackerLabel.until = this.time + secs;
    this.hackerLabel.bubble.textContent = text;
    this.hackerLabel.bubble.style.opacity = '1';
    this.pushChannel('hacker', text);
  }

  private updateHacker(dt: number, time: number) {
    const typing = !!this.attack;
    this.hackerAct.t += dt;
    const drive: Drive = {
      activity: typing ? 'type' : 'idle',
      actT: this.hackerAct.t,
      actDur: 0,
      speed: 0,
      gait: 0,
      sit: 1,
      mood: typing ? 'focused' : 'neutral',
      talking: time < this.hackerLabel.until,
      lookYaw: typing ? 0 : Math.sin(time * 0.3) * 0.25,
      lookPitch: typing ? -0.35 : -0.15,
      hold: 'none',
      seed: 7,
    };
    this.hacker.update(dt, drive, time);
    if (this.hackerLabel.text && time > this.hackerLabel.until) {
      this.hackerLabel.text = '';
      this.hackerLabel.bubble.style.opacity = '0';
    }
  }

  private applyEffect(e: WorldEffect) {
    switch (e.type) {
      case 'screen':
        if (e.screen !== 'status') this.office.screens[e.screen].set(e.content);
        break;
      case 'sticky': {
        const look = this.stickyLook(e.key, e.isNew);
        this.office.addSticky(e.key, e.name, look.tone, look.tag);
        if (!this.board.stickies.some((s) => s.key === e.key)) this.board = { ...this.board, stickies: [...this.board.stickies, { key: e.key, name: e.name, isNew: e.isNew }] };
        break;
      }
      case 'tray':
        this.office.setTray(e.state);
        this.board = { ...this.board, tray: e.state };
        break;
      case 'rack':
        this.office.setRack(e.state);
        break;
      case 'spawn':
        this.office.spawn(e.prop, e.spot);
        break;
      case 'clearSpawn':
        this.office.clearSpawn(e.spot);
        break;
      case 'stampMark':
        this.office.stampMark(e.passed);
        this.board = { ...this.board, verdict: e.passed ? 'pass' : 'fail', lastRecall: e.recall ?? this.board.lastRecall };
        break;
      case 'attempt':
        this.board = { ...this.board, attempts: Math.max(this.board.attempts, e.n) };
        break;
      case 'detections':
        this.board = { ...this.board, detectionsLive: this.board.detectionsLive + e.delta };
        break;
      case 'mail':
        this.office.mail(e.severity, e.outcome);
        break;
    }
    this.refreshStatus();
  }

  private lookPoint(t: LookTarget, self: AgentActor): THREE.Vector3 | null {
    if (t === 'screen') return this.office.look[self.id] ?? null;
    if (t === 'camera') return this.camera.position;
    if (t in this.actorsById) {
      const o = this.actorsById[t as AgentId];
      return new THREE.Vector3(o.pos.x, o.seated ? 0.98 : 1.12, o.pos.y);
    }
    if (t in this.office.look) return this.office.look[t];
    const spot = SPOTS[t as keyof typeof SPOTS];
    if (spot) {
      if (t === 'whiteboard' || t === 'whiteboardSide') return this.office.look.whiteboard;
      if (t === 'rackSide') return this.office.look.rack;
      return new THREE.Vector3(spot.at[0], 1, spot.at[1]);
    }
    return null;
  }

  // ------------------------------------------------------------------ labels
  private makeLabel(id: AgentId, ch: Character) {
    const root = document.createElement('div');
    Object.assign(root.style, { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', transform: 'translateY(-6px)', pointerEvents: 'none' });
    const bubble = document.createElement('div');
    Object.assign(bubble.style, {
      maxWidth: '220px',
      padding: '6px 10px',
      borderRadius: '12px',
      background: 'rgba(255,255,255,0.96)',
      color: '#141824',
      font: '600 11.5px/1.35 Inter, system-ui, sans-serif',
      boxShadow: '0 6px 18px rgba(0,0,0,0.35)',
      border: `2px solid ${AGENTS[id].css}`,
      opacity: '0',
      transform: 'translateY(6px) scale(0.92)',
      transition: 'opacity 180ms ease, transform 220ms cubic-bezier(.2,1.4,.4,1)',
      textAlign: 'center',
      position: 'relative',
    });
    const tag = document.createElement('div');
    Object.assign(tag.style, {
      display: 'flex',
      alignItems: 'center',
      gap: '5px',
      padding: '2px 8px 2px 6px',
      borderRadius: '999px',
      background: 'rgba(12,15,24,0.78)',
      color: '#e9edf8',
      font: '600 10px/1.4 Inter, system-ui, sans-serif',
      letterSpacing: '0.02em',
      backdropFilter: 'blur(4px)',
      whiteSpace: 'nowrap',
    });
    const dot = document.createElement('span');
    Object.assign(dot.style, { width: '7px', height: '7px', borderRadius: '50%', background: AGENTS[id].css, boxShadow: `0 0 8px ${AGENTS[id].css}` });
    const duty = document.createElement('span');
    Object.assign(duty.style, { fontWeight: '500', opacity: '0.62' });
    duty.textContent = `· ${AGENTS[id].duty}`;
    tag.append(dot, document.createTextNode(AGENTS[id].name), duty);
    root.append(bubble, tag);
    const obj = new CSS2DObject(root);
    ch.labelAnchor.add(obj);
    this.bubbles[id] = { root, bubble, tag, text: '' };
  }

  private makeHackerLabel() {
    const root = document.createElement('div');
    Object.assign(root.style, { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', pointerEvents: 'none' });
    const bubble = document.createElement('div');
    Object.assign(bubble.style, {
      maxWidth: '220px',
      padding: '6px 10px',
      borderRadius: '12px',
      background: 'rgba(20,6,8,0.94)',
      color: '#ffd6d6',
      font: '600 11.5px/1.35 Inter, system-ui, sans-serif',
      border: '2px solid #ff4d4f',
      opacity: '0',
      transition: 'opacity 180ms ease',
      textAlign: 'center',
    });
    const tag = document.createElement('div');
    Object.assign(tag.style, { padding: '2px 8px', borderRadius: '999px', background: 'rgba(60,8,12,0.85)', color: '#ffb3b3', font: '700 10px/1.4 Inter, system-ui, sans-serif', whiteSpace: 'nowrap' });
    tag.textContent = 'Red team · simulated attacker';
    root.append(bubble, tag);
    const obj = new CSS2DObject(root);
    this.hacker.labelAnchor.position.y = 1.38;
    this.hacker.labelAnchor.add(obj);
    this.hackerLabel = { bubble, text: '', until: 0 };
  }

  private updateLabels() {
    for (const id of AGENT_ORDER) {
      const a = this.actorsById[id];
      const b = this.bubbles[id];
      const text = a.bubble?.text ?? '';
      if (text !== b.text) {
        b.text = text;
        if (text) this.pushChannel(id, text);
        if (text) b.bubble.textContent = text;
        b.bubble.style.opacity = text ? '1' : '0';
        b.bubble.style.transform = text ? 'translateY(0) scale(1)' : 'translateY(6px) scale(0.92)';
      }
      b.tag.style.opacity = this.hovered === id || this.selected === id || text ? '1' : '0.72';
      a.character.labelAnchor.position.y = a.seated ? 1.38 : 1.58;
    }
  }

  // ------------------------------------------------------------------ input
  private pointer = new THREE.Vector2();
  private downAt: [number, number] | null = null;
  private ray = new THREE.Raycaster();

  private pick(ev: PointerEvent): AgentId | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    this.ray.setFromCamera(this.pointer, this.camera);
    const hits = this.ray.intersectObjects(AGENT_ORDER.map((id) => this.actorsById[id].character.root), true);
    for (const h of hits) {
      const id = h.object.userData.agent as AgentId | undefined;
      if (id) return id;
    }
    return null;
  }

  private onPointerMove = (ev: PointerEvent) => {
    const id = this.pick(ev);
    if (id !== this.hovered) {
      this.hovered = id;
      this.renderer.domElement.style.cursor = id ? 'pointer' : 'grab';
    }
  };

  private onPointerDown = (ev: PointerEvent) => {
    this.downAt = [ev.clientX, ev.clientY];
  };

  private onPointerUp = (ev: PointerEvent) => {
    if (!this.downAt) return;
    const moved = Math.hypot(ev.clientX - this.downAt[0], ev.clientY - this.downAt[1]);
    this.downAt = null;
    if (moved > 5) return;
    const id = this.pick(ev);
    this.select(id, !!id);
    this.callbacks.onSelect?.(id);
  };

  private resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
  }

  // ------------------------------------------------------------------ loop
  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    this.timer.update();
    const raw = Math.min(0.05, this.timer.getDelta());
    if (!this.visible) return;
    const dt = this.paused ? 0 : raw * this.effSpeed;
    this.time += dt;
    if (!this.paused) this.direct();
    if (this.cine.step !== null && !this.paused) {
      const before = this.cine.step;
      const st = this.cine.step;
      if ((st === 'detect' || st === 'alert' || st === 'report' || st === 'review' || st === 'email') && !this.cueDone.has(st) && this.time - this.cine.since > TIMING.travel + 2) this.cue(st);
      this.cine = cineTick(this.cine, this.time);
      if (this.cine.step !== before) this.onCineStep(before);
      else if (this.time - this.cineDetailAt > 0.5) {
        this.cineDetailAt = this.time;
        this.emit(false);
      }
    }
    for (const id of AGENT_ORDER) this.actorsById[id].update(dt, this.time);
    this.updateHacker(dt, this.time);
    this.office.update(dt, this.time);
    this.updateCamera(raw);
    this.updateLabels();
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
    this.snapAcc += raw;
    if (this.snapAcc > 0.25) {
      this.snapAcc = 0;
      this.emit(false);
    }
  };

  /** WASD / arrow keys walk the camera across the floor; double-click flies to a spot. */
  private bindMovement() {
    const el = this.renderer.domElement;
    el.tabIndex = 0;
    el.style.outline = 'none';
    const MOVE = ['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'];
    const down = (ev: KeyboardEvent) => {
      const k = ev.key.toLowerCase();
      if (!MOVE.includes(k)) return;
      ev.preventDefault();
      this.keys.add(k);
      this.camGoal = null;
      this.follow = null;
    };
    const up = (ev: KeyboardEvent) => this.keys.delete(ev.key.toLowerCase());
    el.addEventListener('keydown', down);
    el.addEventListener('keyup', up);
    el.addEventListener('blur', () => this.keys.clear());
    el.addEventListener('pointerdown', () => el.focus({ preventScroll: true }));
    el.addEventListener('dblclick', (ev) => {
      const r = el.getBoundingClientRect();
      const ndc = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
      this.raycaster.setFromCamera(ndc, this.camera);
      const hit = new THREE.Vector3();
      if (!this.raycaster.ray.intersectPlane(this.floorPlane, hit)) return;
      hit.x = THREE.MathUtils.clamp(hit.x, ROOM.minX + 0.5, ROOM.maxX - 0.5);
      hit.z = THREE.MathUtils.clamp(hit.z, ROOM.minZ + 0.5, ROOM.maxZ - 0.5);
      const target = new THREE.Vector3(hit.x, 0.7, hit.z);
      const offset = this.camera.position.clone().sub(this.controls.target);
      offset.setLength(Math.min(offset.length(), 5.5));
      this.follow = null;
      this.camGoal = { pos: target.clone().add(offset).setY(Math.max(1.6, target.y + offset.y)), target };
    });
  }

  private walkCamera(dt: number) {
    if (!this.keys.size) return;
    const k = this.keys;
    const fwd = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0);
    const side = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0);
    const turn = (k.has('e') ? 1 : 0) - (k.has('q') ? 1 : 0);
    const dir = this.controls.target.clone().sub(this.camera.position).setY(0);
    if (dir.lengthSq() < 1e-6) return;
    dir.normalize();
    const right = new THREE.Vector3(-dir.z, 0, dir.x);
    const speed = 3.2 * dt;
    const move = dir.multiplyScalar(fwd * speed).add(right.multiplyScalar(side * speed));
    this.camera.position.add(move);
    this.controls.target.add(move);
    if (turn) {
      const off = this.camera.position.clone().sub(this.controls.target);
      off.applyAxisAngle(new THREE.Vector3(0, 1, 0), -turn * 1.4 * dt);
      this.camera.position.copy(this.controls.target).add(off);
    }
  }

  /** Keep the point the camera orbits around inside the office. */
  private clampTarget() {
    const t = this.controls.target;
    const cx = THREE.MathUtils.clamp(t.x, ROOM.minX + 0.3, ROOM.maxX - 0.3);
    const cz = THREE.MathUtils.clamp(t.z, ROOM.minZ + 0.3, ROOM.maxZ - 0.3);
    const cy = THREE.MathUtils.clamp(t.y, 0, ROOM.wallHeight);
    if (cx !== t.x || cy !== t.y || cz !== t.z) {
      const d = new THREE.Vector3(cx - t.x, cy - t.y, cz - t.z);
      t.add(d);
      this.camera.position.add(d);
    }
  }

  /** Never let the camera slip behind (or into) the two walls. */
  private clampCamera() {
    const c = this.camera.position;
    if (c.y > ROOM.wallHeight + 0.6) return;
    const minX = ROOM.minX + 0.25;
    const minZ = ROOM.minZ + 0.25;
    if (c.x < minX) c.x = minX;
    if (c.z < minZ) c.z = minZ;
  }

  /** The shot the Follow camera is on: the attack sequence first, then the training beat. */
  private currentShot(): { shot: Shot; key: string } | null {
    if (this.cine.step !== null) {
      const shot = shotFor(this.cine);
      return shot ? { shot, key: `cine:${this.cine.step}:${shot.kind}` } : null;
    }
    if (this.trainingShot && this.followAttacks && !this.trainingByUser && (this.mode !== 'rest' || this.finale)) return this.trainingShot;
    return null;
  }

  /**
   * One continuous camera move: ease between shots on a gentle arc, then hold with a slow push-in.
   * When a move lands, the attack sequence hears 'arrived' and the office plays the step's cue.
   */
  private updateCinema(dt: number): boolean {
    const cur = this.currentShot();
    if (!cur) return false;
    const { shot, key } = cur;
    let goalPos: THREE.Vector3;
    let goalTarget: THREE.Vector3;
    if (shot.kind === 'fixed') {
      goalPos = new THREE.Vector3(...shot.pos);
      goalTarget = new THREE.Vector3(...shot.target);
    } else {
      const a = this.actorsById[shot.agent];
      goalTarget = new THREE.Vector3(a.pos.x, shot.lookUp, a.pos.y);
      goalPos = goalTarget.clone().add(new THREE.Vector3(...shot.offset));
    }
    if (key !== this.cineShotKey) {
      this.cineShotKey = key;
      this.cineArrived = false;
      const from = this.camera.position.clone();
      const fromTarget = this.controls.target.clone();
      const dist = from.distanceTo(goalPos) + fromTarget.distanceTo(goalTarget) * 0.5;
      // long moves crane up and out over the open side of the office, never through people or furniture
      const out = Math.min(1, dist / 9);
      const ctrl = from.clone().add(goalPos).multiplyScalar(0.5).add(new THREE.Vector3(1.0, 1.1, 1.2).normalize().multiplyScalar(dist * 0.32 * out)).add(new THREE.Vector3(0, 0.6 + out * 1.6, 0));
      const ctrlTarget = fromTarget.clone().add(goalTarget).multiplyScalar(0.5);
      this.cineMove = { fromPos: from, fromTarget, ctrl, ctrlTarget, t: 0, dur: dist < 0.05 ? 0 : moveSeconds(dist) };
      this.cineHold = 0;
    }
    const m = this.cineMove;
    if (m && m.t < m.dur) {
      m.t += dt;
      const k = ease(m.t / m.dur);
      // quadratic Bezier: from → (high, pulled-back control point) → shot
      const bez = (a: THREE.Vector3, c: THREE.Vector3, b: THREE.Vector3, out: THREE.Vector3) =>
        out.copy(a).multiplyScalar((1 - k) * (1 - k)).addScaledVector(c, 2 * (1 - k) * k).addScaledVector(b, k * k);
      bez(m.fromPos, m.ctrl, goalPos, this.camera.position);
      bez(m.fromTarget, m.ctrlTarget, goalTarget, this.controls.target);
    } else {
      if (!this.cineArrived) {
        this.cineArrived = true;
        this.onArrived();
      }
      // hold: a slow push-in keeps the shot alive; tracking shots keep the agent framed
      this.cineHold += dt;
      const push = Math.min(1, this.cineHold / 10) * 0.06;
      const held = goalPos.clone().lerp(goalTarget, push);
      const f = 1 - Math.exp(-(shot.kind === 'track' ? 4 : 2.5) * dt);
      this.camera.position.lerp(held, f);
      this.controls.target.lerp(goalTarget, f);
    }
    this.camera.lookAt(this.controls.target);
    return true;
  }

  /** The camera reached the attack step's shot: start the hold and play what it is there to show. */
  private onArrived() {
    const step = this.cine.step;
    if (step === null) return;
    this.cine = cineEvent(this.cine, { type: 'arrived' }, this.time);
    if (step === 'detect' || step === 'alert' || step === 'report' || step === 'review' || step === 'email') this.cue(step);
    this.emit(true);
  }

  /** After a cinematic shot, the orbit limits start wide enough to include it, then ease back. */
  private relaxLimits() {
    const off = this.camera.position.clone().sub(this.controls.target);
    const az = Math.atan2(off.x, off.z);
    const polar = Math.acos(Math.min(1, Math.max(-1, off.y / Math.max(1e-6, off.length()))));
    this.limits = { minAz: Math.min(AZIMUTH[0], az - 0.02), maxAz: Math.max(AZIMUTH[1], az + 0.02), maxPolar: Math.max(1.38, polar + 0.02) };
    this.applyLimits();
  }

  private applyLimits() {
    this.controls.minAzimuthAngle = this.limits.minAz;
    this.controls.maxAzimuthAngle = this.limits.maxAz;
    this.controls.maxPolarAngle = this.limits.maxPolar;
  }

  private easeLimits(dt: number) {
    const l = this.limits;
    if (l.minAz >= AZIMUTH[0] && l.maxAz <= AZIMUTH[1] && l.maxPolar <= 1.38) return;
    const step = 0.5 * dt;
    l.minAz = Math.min(AZIMUTH[0], l.minAz + step);
    l.maxAz = Math.max(AZIMUTH[1], l.maxAz - step);
    l.maxPolar = Math.max(1.38, l.maxPolar - step);
    this.applyLimits();
  }

  private updateCamera(dt: number) {
    if (this.updateCinema(dt)) return;
    if (this.cineShotKey) {
      // a shot just ended (a training run finished, or the attack sequence wrapped up)
      this.cineShotKey = '';
      this.cineMove = null;
      this.relaxLimits();
    }
    this.easeLimits(dt);
    this.walkCamera(dt);
    if (this.follow) {
      const a = this.actorsById[this.follow];
      const p = new THREE.Vector3(a.pos.x, 0.8, a.pos.y);
      const delta = p.clone().sub(this.followLast);
      this.followLast.copy(p);
      if (this.camGoal) {
        this.camGoal.pos.add(delta);
        this.camGoal.target.add(delta);
      } else {
        this.camera.position.add(delta);
        this.controls.target.add(delta);
      }
    }
    if (this.camGoal) {
      const k = 1 - Math.exp(-3.2 * dt);
      this.camera.position.lerp(this.camGoal.pos, k);
      this.controls.target.lerp(this.camGoal.target, k);
      if (this.camera.position.distanceTo(this.camGoal.pos) < 0.02 && this.controls.target.distanceTo(this.camGoal.target) < 0.02) this.camGoal = null;
    }
    this.controls.update();
    this.clampTarget();
    this.clampCamera();
    if (this.shakeAmt > 0.001) {
      this.shakeAmt *= Math.exp(-9 * dt);
      this.camera.position.x += (Math.random() - 0.5) * this.shakeAmt;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeAmt;
    }
  }

  private cinemaSnapshot(): CinemaSnapshot | null {
    if (this.finale && this.cine.step === null) {
      const steps = trainingTracker('published', 99).map((x) => ({ ...x, state: 'done' as const }));
      return { kind: 'training', step: 'complete', index: steps.length, total: steps.length, caption: this.finale.caption, detail: this.finale.detail, steps };
    }
    if (this.cine.step !== null) {
      return {
        kind: 'attack',
        step: this.cine.step,
        index: cineIndex(this.cine.step),
        total: CINE_STEPS.length,
        caption: cineCaption(this.cine),
        detail: cineDetail(this.cine, this.burst),
        steps: cineTracker(this.cine),
      };
    }
    if (this.trainingShot && this.followAttacks && !this.trainingByUser && this.mode !== 'rest') {
      const beat = this.story.beats[this.cursor];
      if (!beat) return null;
      const reached = this.story.beats.slice(0, this.cursor + 1).reduce((m, b) => Math.max(m, trainingStage(b.kind)), -1);
      const steps = trainingTracker(beat.kind, reached);
      const i = steps.findIndex((x) => x.state === 'current');
      return { kind: 'training', step: beat.kind, index: i + 1, total: steps.length, caption: beat.title, detail: beat.narration, steps };
    }
    return null;
  }

  private emit(force: boolean) {
    const agents = {} as Record<AgentId, AgentSnapshot>;
    for (const id of AGENT_ORDER) {
      const a = this.actorsById[id];
      agents[id] = { status: a.ambient && a.ambientLabel ? a.ambientLabel : a.status, state: a.state, bubble: a.bubble?.text ?? null, ambient: a.ambient };
    }
    const ctx = this.socContext();
    const soc: SocSnapshot = {
      context: ctx,
      streaming: this.socStreaming,
      alert: this.alert,
      attack: this.attack ? { key: this.attack.key, name: this.attack.name, at: this.attack.at } : null,
      standupSpeaker: ctx === 'standup' ? this.standup.speaker : null,
      dispatch: this.dispatching?.info ?? null,
    };
    const snap: FloorSnapshot = {
      mode: this.mode,
      soc,
      channel: this.channel,
      cursor: this.cursor,
      total: this.story.beats.length,
      paused: this.paused,
      speed: this.speed,
      effectiveSpeed: this.effSpeed,
      agents,
      board: this.board,
      followAttacks: this.followAttacks,
      cinema: this.cinemaSnapshot(),
    };
    const key = JSON.stringify([soc, this.channel.length, snap.mode, snap.cursor, snap.total, snap.paused, snap.speed, snap.effectiveSpeed, agents, snap.board.detectionsLive, snap.board.tray, snap.board.stickies.length, snap.followAttacks, snap.cinema?.caption, snap.cinema?.detail]);
    if (!force && key === this.lastSnap) return;
    this.lastSnap = key;
    this.callbacks.onSnapshot?.(snap);
  }
}

/** WebGL available in this browser? */
export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch {
    return false;
  }
}
