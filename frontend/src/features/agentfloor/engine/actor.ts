/**
 * AgentActor executes an agent's task queue in the 3D world: walking paths around furniture,
 * standing up and sitting down, turning to face people, performing activities, holding and
 * handing over props, waiting for teammates, and working with natural variation.
 *
 * It also runs the agent's attention: what it looks at when nobody tells it (the screen while
 * working, the path ahead while walking, a colleague walking past, the camera now and then).
 */
import * as THREE from 'three';
import type { AgentId } from '../agents';
import type { Rng } from '../ambient';
import { SPOTS, type SpotId, type Vec2 } from '../layout';
import type { Activity, LookTarget, Mood, Task, WorldEffect } from '../planner';
import type { Character } from './character';
import type { NavGrid } from './nav';
import type { Drive } from './poses';

export interface Stage {
  nav: NavGrid;
  actor(id: AgentId): AgentActor;
  actors(): AgentActor[];
  lookPoint(target: LookTarget, self: AgentActor): THREE.Vector3 | null;
  applyEffect(effect: WorldEffect): void;
  signals: Set<string>;
  setChair(agent: AgentId, occupied: boolean): void;
  shake(amount: number): void;
}

const SPOT_LABEL: Partial<Record<SpotId, string>> = {
  whiteboard: 'the threat board',
  whiteboardSide: 'the threat board',
  rack: 'the sandbox',
  rackSide: 'the sandbox',
  tray: 'the approval tray',
  statusWall: 'the status wall',
  intake: 'the intake table',
  coffee: 'the coffee machine',
  bookshelf: 'the bookshelf',
  window: 'the window',
  meetingN: 'the meeting table',
  meetingE: 'the meeting table',
  meetingS: 'the meeting table',
  meetingW: 'the meeting table',
};

const ACTIVITY_LABEL: Record<Activity, string> = {
  idle: 'Idle',
  type: 'Typing',
  read: 'Reading',
  write: 'Writing on the threat board',
  point: 'Pointing it out',
  inspect: 'Inspecting',
  stamp: 'Stamping the verdict',
  celebrate: 'Celebrating',
  frustrated: 'Frustrated',
  think: 'Thinking',
  talk: 'Talking',
  give: 'Handing over',
  receive: 'Receiving',
  insert: 'Loading the sandbox',
  pickup: 'Picking up',
  putdown: 'Putting down',
  sip: 'Sipping coffee',
  shrug: 'Shrugging',
  nod: 'Nodding',
  stretch: 'Stretching',
  lookAround: 'Looking around',
  browse: 'Browsing books',
  wave: 'Waving',
};

const WALK_SPEED = 1.2;
const HURRY_SPEED = 1.55;
const STEP = 0.36;

const wrap = (a: number) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};

interface Running {
  task: Task;
  t: number;
  phase: number;
  path?: Vec2[];
  wp?: number;
  dest?: Vec2;
  heading?: number;
  /** work: current segment */
  seg?: { activity: Activity; until: number; mood: Mood };
  started?: boolean;
}

export type ActorState = 'idle' | 'walking' | 'working' | 'waiting' | 'acting';

export class AgentActor {
  readonly id: AgentId;
  readonly character: Character;
  pos = new THREE.Vector2();
  heading = 0;
  speed = 0;
  gait = 0;
  sit = 0;
  sitTarget = 0;
  seated = false;
  activity: Activity = 'idle';
  actT = 0;
  actDur = 0;
  mood: Mood = 'neutral';
  bubble: { text: string; until: number } | null = null;
  /** What the agent is doing in plain words, for the roster. */
  status = 'Idle';
  state: ActorState = 'idle';
  /** Set by the director: the queue holds ambient (not pipeline) tasks. */
  ambient = false;
  ambientLabel = '';
  lastAmbient: string | null = null;
  idleFor = 0;
  private queue: Task[] = [];
  private cur: Running | null = null;
  private lookTarget: LookTarget | null = null;
  private lookYaw = 0;
  private lookPitch = 0;
  private glance: { target: LookTarget; until: number } | null = null;
  private nextGlance = 2;
  private interruptWork = false;
  private time = 0;
  private seed: number;

  constructor(id: AgentId, character: Character, private stage: Stage, private rng: Rng) {
    this.id = id;
    this.character = character;
    this.seed = { analyst: 1, detection: 2, engineer: 3, judge: 4 }[id] * 17.3;
  }

  // ------------------------------------------------------------------ queue control
  enqueue(tasks: Task[], ambient = false) {
    this.queue.push(...tasks);
    this.ambient = ambient;
  }

  /** Drop everything queued (the current task finishes its current motion gracefully). */
  clear() {
    this.queue = [];
    this.cur = null;
    this.interruptWork = false;
    this.activity = 'idle';
    this.ambient = false;
    this.ambientLabel = '';
  }

  /** An open-ended work task ends at the next opportunity. */
  endOpenWork() {
    this.interruptWork = true;
  }

  get busy(): boolean {
    return this.cur !== null || this.queue.length > 0;
  }

  /** Nothing left to do for the current beat (an open work task counts as settled). */
  get settled(): boolean {
    if (this.ambient) return true; // free-time activities never hold up the pipeline
    if (this.cur?.task.kind === 'work' && this.cur.task.open && !this.interruptWork && this.queue.length === 0) return true;
    return !this.busy;
  }

  get inOpenWork(): boolean {
    return this.cur?.task.kind === 'work' && this.cur.task.open && !this.interruptWork;
  }

  /** Place the agent instantly (used when a replay jumps). */
  teleport(spot: SpotId, seated: boolean) {
    const s = SPOTS[spot];
    this.pos.set(s.at[0], s.at[1]);
    this.heading = s.heading;
    this.speed = 0;
    this.seated = seated;
    this.sit = this.sitTarget = seated ? 1 : 0;
    this.stage.setChair(this.id, seated);
    this.queue = [];
    this.cur = null;
    this.activity = 'idle';
    this.character.hold(null);
    this.bubble = null;
  }

  say(text: string, duration?: number) {
    this.bubble = { text, until: this.time + (duration ?? Math.min(6, Math.max(2.2, 1.6 + text.length * 0.05))) };
  }

  // ------------------------------------------------------------------ per frame
  update(dt: number, time: number) {
    this.time = time;
    if (!this.cur && this.queue.length) this.cur = { task: this.queue.shift()!, t: 0, phase: 0 };
    if (this.cur) {
      this.cur.t += dt;
      if (this.step(this.cur, dt)) this.cur = null;
      this.idleFor = 0;
    } else {
      this.idleFor += dt;
      this.activity = 'idle';
      this.state = 'idle';
      this.status = this.seated ? 'At the desk' : 'Idle';
      this.lookTarget = this.seated ? 'screen' : null;
    }
    if (!(this.cur && this.cur.task.kind === 'goto')) this.speed = Math.max(0, this.speed - dt * 5);

    this.actT += dt;
    this.sit += (this.sitTarget - this.sit) * (1 - Math.exp(-6 * dt));
    if (this.bubble && time > this.bubble.until) this.bubble = null;

    this.attention(dt, time);
    const drive: Drive = {
      activity: this.activity,
      actT: this.actT,
      actDur: this.actDur,
      speed: this.speed,
      gait: this.gait,
      sit: this.sit,
      mood: this.mood,
      talking: !!this.bubble || this.activity === 'talk',
      lookYaw: this.lookYaw,
      lookPitch: this.lookPitch,
      hold: this.character.grip,
      seed: this.seed,
    };
    const root = this.character.root;
    root.position.set(this.pos.x, 0, this.pos.y);
    root.rotation.y = this.heading;
    this.character.update(dt, drive, time);
  }

  private setActivity(a: Activity, dur: number, mood?: Mood) {
    if (this.activity !== a) this.actT = 0;
    this.activity = a;
    this.actDur = dur;
    if (mood) this.mood = mood;
  }

  /** Runs one task for a frame; true when it is finished. */
  private step(r: Running, dt: number): boolean {
    const task = r.task;
    switch (task.kind) {
      case 'goto':
        return this.stepGoto(r, task.spot, !!task.sit, !!task.hurry, dt);
      case 'stand': {
        if (!this.seated && this.sit < 0.1) return true;
        this.state = 'acting';
        this.status = 'Standing up';
        this.sitTarget = 0;
        this.seated = false;
        this.stage.setChair(this.id, false);
        return this.sit < 0.1;
      }
      case 'face': {
        const p = this.targetPoint(task.target);
        if (!p) return true;
        const want = Math.atan2(p[0] - this.pos.x, p[1] - this.pos.y);
        return this.turnTo(want, dt) || r.t > 2;
      }
      case 'act': {
        if (!r.started) {
          r.started = true;
          this.setActivity(task.activity, task.duration, task.mood);
          this.actT = 0;
          if (task.say) this.say(task.say, Math.max(task.duration + 0.8, 2.2));
          this.lookTarget = task.look ?? (this.seated ? 'screen' : null);
        }
        this.state = 'acting';
        this.status = task.say ?? ACTIVITY_LABEL[task.activity];
        if (task.activity === 'stamp' && r.phase === 0 && r.t > 0.45) {
          r.phase = 1;
          this.character.bump(1);
          this.stage.shake(0.06);
        }
        if (task.activity === 'celebrate' && r.phase === 0 && r.t > 0.5) {
          r.phase = 1;
          this.character.bump(0.7);
        }
        if (r.t >= task.duration) {
          this.setActivity('idle', 0);
          if (task.mood && task.mood !== 'focused') this.mood = 'neutral';
          return true;
        }
        return false;
      }
      case 'say':
        this.say(task.text, task.duration);
        if (task.mood) this.mood = task.mood;
        return true;
      case 'hold':
        this.character.hold(task.prop);
        return true;
      case 'effect':
        if (r.t < (task.delay ?? 0)) return false;
        this.stage.applyEffect(task.effect);
        return true;
      case 'signal':
        this.stage.signals.add(task.name);
        return true;
      case 'await': {
        this.state = 'waiting';
        this.status = 'Waiting for a teammate';
        return this.stage.signals.has(task.name) || r.t > (task.timeout ?? 20);
      }
      case 'meet': {
        const other = this.stage.actor(task.other);
        const dx = this.pos.x - other.pos.x;
        const dz = this.pos.y - other.pos.y;
        const len = Math.hypot(dx, dz) || 1;
        // stand in front of a seated colleague's chair side, or beside a standing one
        let dest: Vec2 = [other.pos.x + (dx / len) * 0.72, other.pos.y + (dz / len) * 0.72];
        if (!this.stage.nav.isFree(dest)) dest = this.stage.nav.nearestFree(dest);
        this.queue.unshift({ kind: 'goto', spot: dest }, { kind: 'face', target: task.other });
        return true;
      }
      case 'give': {
        const other = this.stage.actor(task.to);
        other.character.hold(this.character.holding);
        this.character.hold(null);
        return true;
      }
      case 'work':
        return this.stepWork(r, task, dt);
    }
  }

  private stepGoto(r: Running, spot: SpotId | Vec2, sit: boolean, hurry: boolean, dt: number): boolean {
    const target: Vec2 = typeof spot === 'string' ? SPOTS[spot].at : spot;
    const heading = typeof spot === 'string' ? SPOTS[spot].heading : undefined;
    const label = typeof spot === 'string' ? (SPOT_LABEL[spot] ?? (spot.endsWith('Seat') || spot.endsWith('Stand') ? 'a desk' : 'a spot')) : 'a teammate';
    // phase 0: stand up if seated somewhere else
    if (r.phase === 0) {
      const there = Math.hypot(target[0] - this.pos.x, target[1] - this.pos.y) < 0.06;
      if (there && this.seated === sit) return true;
      if (there && sit) {
        r.phase = 3;
      } else if (this.seated || this.sit > 0.1) {
        this.sitTarget = 0;
        this.seated = false;
        this.stage.setChair(this.id, false);
        this.state = 'acting';
        this.status = 'Getting up';
        if (this.sit > 0.12) return false;
        r.phase = 1;
      } else r.phase = 1;
    }
    if (r.phase === 1) {
      if (!r.path) {
        r.path = this.stage.nav.path([this.pos.x, this.pos.y], target);
        r.wp = 0;
      }
      this.state = 'walking';
      this.status = `Walking to ${label}`;
      this.activity = 'idle';
      const wp = r.path[r.wp!];
      const dx = wp[0] - this.pos.x;
      const dz = wp[1] - this.pos.y;
      const dist = Math.hypot(dx, dz);
      const last = r.wp === r.path.length - 1;
      if (dist < (last ? 0.04 : 0.22)) {
        if (last) {
          r.phase = 2;
          this.speed = Math.min(this.speed, 0.3);
        } else r.wp!++;
        return false;
      }
      const want = Math.atan2(dx, dz);
      const diff = wrap(want - this.heading);
      this.heading = wrap(this.heading + Math.sign(diff) * Math.min(Math.abs(diff), dt * 7));
      const remaining = this.remaining(r);
      const max = hurry ? HURRY_SPEED : WALK_SPEED;
      const targetSpeed = max * Math.max(0.15, 1 - Math.abs(diff) / 1.4) * Math.min(1, 0.25 + remaining / 0.9);
      this.speed += (targetSpeed - this.speed) * (1 - Math.exp(-5 * dt));
      // personal space: sidestep a colleague in the way
      let px = Math.sin(this.heading);
      let pz = Math.cos(this.heading);
      for (const o of this.stage.actors()) {
        if (o === this) continue;
        const ox = o.pos.x - this.pos.x;
        const oz = o.pos.y - this.pos.y;
        const od = Math.hypot(ox, oz);
        if (od < 0.6 && od > 0.001 && ox * px + oz * pz > 0) {
          const side = ox * pz - oz * px > 0 ? -1 : 1;
          const f = 0.6 * (1 - od / 0.6);
          const sx = side * pz * f;
          const sz = -side * px * f;
          px += sx;
          pz += sz;
          if (this.glance === null) this.glance = { target: o.id, until: this.time + 1.2 };
        }
      }
      const pl = Math.hypot(px, pz) || 1;
      const step = Math.min(this.speed * dt, dist);
      this.pos.x += (px / pl) * step;
      this.pos.y += (pz / pl) * step;
      this.gait += (this.speed * dt * Math.PI) / STEP;
      return false;
    }
    if (r.phase === 2) {
      this.speed = Math.max(0, this.speed - dt * 6);
      this.pos.x += (target[0] - this.pos.x) * Math.min(1, dt * 8);
      this.pos.y += (target[1] - this.pos.y) * Math.min(1, dt * 8);
      if (heading !== undefined && !this.turnTo(heading, dt)) return false;
      if (!sit) return this.speed < 0.05 || r.t > 8;
      r.phase = 3;
    }
    // phase 3: sit down
    this.speed = 0;
    this.status = 'Sitting down';
    this.sitTarget = 1;
    this.stage.setChair(this.id, true);
    if (this.sit > 0.9) {
      this.seated = true;
      return true;
    }
    return false;
  }

  private remaining(r: Running): number {
    if (!r.path) return 0;
    let d = 0;
    let px = this.pos.x;
    let pz = this.pos.y;
    for (let i = r.wp!; i < r.path.length; i++) {
      d += Math.hypot(r.path[i][0] - px, r.path[i][1] - pz);
      px = r.path[i][0];
      pz = r.path[i][1];
    }
    return d;
  }

  private turnTo(want: number, dt: number): boolean {
    const diff = wrap(want - this.heading);
    if (Math.abs(diff) < 0.03) {
      this.heading = want;
      return true;
    }
    this.heading = wrap(this.heading + Math.sign(diff) * Math.min(Math.abs(diff), dt * 5));
    // turning in place: little shuffle steps
    if (!this.seated) this.gait += dt * 6;
    return false;
  }

  private stepWork(r: Running, task: Extract<Task, { kind: 'work' }>, dt: number): boolean {
    const elapsed = r.t;
    if (!task.open && elapsed >= task.duration) {
      this.interruptWork = false;
      this.setActivity('idle', 0);
      return true;
    }
    if (task.open && this.interruptWork) {
      this.interruptWork = false;
      this.setActivity('idle', 0);
      return true;
    }
    this.state = 'working';
    this.lookTarget = task.activity === 'inspect' ? 'rack' : this.seated ? 'screen' : null;
    if (!r.seg || elapsed >= r.seg.until) {
      // alternate focused work with short, varied breaks
      const breakChance = r.seg && r.seg.activity === task.activity ? 0.45 : 0;
      if (this.rng() < breakChance) {
        const options: [Activity, number, number, Mood][] = [
          ['think', 1.2, 2.2, 'focused'],
          ['lookAround', 0.8, 1.6, 'neutral'],
          ['nod', 0.6, 1.0, 'happy'],
          ['stretch', 1.6, 2.2, 'neutral'],
        ];
        if (this.character.holding === 'mug') options.push(['sip', 1.2, 2, 'happy']);
        const pick = options[Math.floor(this.rng() * (options.length - (this.rng() < 0.85 ? 1 : 0)))];
        const len = pick[1] + this.rng() * (pick[2] - pick[1]);
        r.seg = { activity: pick[0], until: elapsed + len, mood: pick[3] };
      } else {
        const len = 2.4 + this.rng() * 3.6;
        r.seg = { activity: task.activity, until: elapsed + len, mood: task.mood ?? 'focused' };
      }
      this.setActivity(r.seg.activity, r.seg.until - elapsed, r.seg.mood);
    }
    this.status =
      task.activity === 'type' ? (this.id === 'engineer' ? 'Writing emulation code' : this.id === 'detection' ? 'Writing detections' : 'Typing') :
      task.activity === 'inspect' ? 'Watching the sandbox run' :
      this.id === 'analyst' ? 'Reading the document' : 'Reading';
    void dt;
    return false;
  }

  private targetPoint(target: SpotId | AgentId): Vec2 | null {
    if (target in SPOTS) return SPOTS[target as SpotId].at;
    const other = this.stage.actor(target as AgentId);
    return other ? [other.pos.x, other.pos.y] : null;
  }

  // ------------------------------------------------------------------ attention
  private attention(dt: number, time: number) {
    // spontaneous glances when nothing in particular holds the attention
    this.nextGlance -= dt;
    if (this.glance && time > this.glance.until) this.glance = null;
    const free = this.state === 'idle' || this.state === 'waiting' || (this.state === 'working' && this.activity !== 'type');
    if (!this.glance && this.nextGlance <= 0 && free) {
      this.nextGlance = 2.5 + this.rng() * 5;
      const others = this.stage.actors().filter((a) => a !== this);
      const moving = others.filter((a) => a.speed > 0.3);
      const pick = moving.length && this.rng() < 0.7 ? moving[Math.floor(this.rng() * moving.length)].id : this.rng() < 0.25 ? 'camera' : others[Math.floor(this.rng() * others.length)].id;
      this.glance = { target: pick as LookTarget, until: time + 0.8 + this.rng() * 1.4 };
    }
    let target: LookTarget | null = this.glance?.target ?? this.lookTarget;
    if (this.state === 'walking' && !this.glance) target = null;
    let yaw = 0;
    let pitch = this.state === 'walking' ? 0.08 : 0;
    if (target === 'down') pitch = 0.4;
    else if (target === 'up') pitch = -0.35;
    else if (target) {
      const p = this.stage.lookPoint(target, this);
      if (p) {
        const eyeY = this.seated ? 0.98 : 1.12;
        const dx = p.x - this.pos.x;
        const dz = p.z - this.pos.y;
        yaw = wrap(Math.atan2(dx, dz) - this.heading);
        pitch = -Math.atan2(p.y - eyeY, Math.hypot(dx, dz));
        if (Math.abs(yaw) > 2.2) yaw = 0; // behind: don't break the neck
      }
    }
    const k = 1 - Math.exp(-5 * dt);
    this.lookYaw += (yaw - this.lookYaw) * k;
    this.lookPitch += (pitch - this.lookPitch) * k;
  }
}
