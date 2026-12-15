/**
 * Procedural body language. Each frame the character's target pose is composed from layers:
 *
 *   base (standing <-> seated) + gait (from distance walked, so feet never slide)
 *   + activity (typing, writing, stamping...) + held prop + gaze + breathing and micro-motion
 *
 * Variation comes from smooth value noise and from irregular impulses (key taps, page flips),
 * not from repeating clips, so no two moments look the same.
 */
import type { Activity, Mood } from '../planner';

export const POSE_KEYS = [
  'hipsY', 'hipsZ', 'hipsX', 'hipsYaw', 'jump',
  'spineX', 'spineY', 'spineZ',
  'headX', 'headY', 'headZ',
  'shLX', 'shLY', 'shLZ', 'elL', 'wrL',
  'shRX', 'shRY', 'shRZ', 'elR', 'wrR',
  'thLX', 'thLZ', 'knL', 'ftL',
  'thRX', 'thRZ', 'knR', 'ftR',
] as const;

export type PoseKey = (typeof POSE_KEYS)[number];
export type Pose = Record<PoseKey, number>;

export function emptyPose(): Pose {
  return Object.fromEntries(POSE_KEYS.map((k) => [k, 0])) as Pose;
}

export interface Drive {
  activity: Activity;
  /** Seconds since the activity started, and its planned length (0 = open). */
  actT: number;
  actDur: number;
  /** Ground speed (m/s) and gait phase (radians, advanced by distance). */
  speed: number;
  gait: number;
  /** 0 standing .. 1 seated. */
  sit: number;
  mood: Mood;
  talking: boolean;
  /** Gaze relative to the body, radians. */
  lookYaw: number;
  lookPitch: number;
  hold: 'none' | 'right' | 'both';
  seed: number;
}

// ------------------------------------------------------------------ noise
function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Smooth 1D value noise in [-1, 1]; non-periodic. */
export function noise(x: number, seed = 0): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return (hash(i + seed * 57.3) * (1 - u) + hash(i + 1 + seed * 57.3) * u) * 2 - 1;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const smooth = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Rises over `a` seconds and falls over the last `b` seconds of `dur`. */
const envelope = (t: number, dur: number, a = 0.3, b = 0.3) => (dur > 0 ? smooth(0, a, t) * (1 - smooth(dur - b, dur, t)) : smooth(0, a, t));

/** Activities that drive the arms themselves (a held prop then follows the hands). */
const USES_ARMS = new Set<Activity>(['type', 'write', 'point', 'inspect', 'stamp', 'celebrate', 'frustrated', 'think', 'talk', 'give', 'receive', 'insert', 'pickup', 'putdown', 'sip', 'shrug', 'stretch', 'browse', 'wave', 'read']);

/** Activities whose motion is a quick strike: the pose follows them more tightly. */
export function isSnappy(d: Drive): boolean {
  return d.activity === 'stamp' || d.activity === 'celebrate';
}

export function composePose(p: Pose, d: Drive, time: number): void {
  const s = d.seed;
  const n = (f: number, o = 0) => noise(time * f + o, s);
  for (const k of POSE_KEYS) p[k] = 0;

  // ---------------------------------------------------------------- base: stand <-> sit
  const st = d.sit;
  p.shLZ = 0.1;
  p.shRZ = -0.1;
  p.elL = -0.15;
  p.elR = -0.15;
  p.hipsY = -0.13 * st;
  p.thLX = p.thRX = -1.5 * st;
  p.knL = p.knR = 1.45 * st;
  p.thLZ = 0.07 * st;
  p.thRZ = -0.07 * st;
  p.spineX = 0.04 * st;

  // weight shift while standing: slow, irregular
  const shift = n(0.23, 3) * (1 - st);
  p.hipsYaw = n(0.17, 9) * 0.05;
  p.spineZ = shift * 0.035;
  p.thLZ += (shift > 0.4 ? 0.06 : 0) * (1 - st);
  p.thRZ -= (shift < -0.4 ? 0.06 : 0) * (1 - st);

  // breathing
  const breath = Math.sin(time * 1.7 + s) * 0.5 + 0.5;
  p.spineX += breath * 0.015;
  p.shLZ += breath * 0.015;
  p.shRZ -= breath * 0.015;

  // ---------------------------------------------------------------- gait
  const w = clamp(d.speed / 0.9, 0, 1) * (1 - st);
  if (w > 0.001) {
    const g = d.gait;
    const stride = 0.55 + 0.2 * clamp(d.speed - 1, 0, 1);
    p.thLX += -Math.sin(g) * stride * w;
    p.thRX += Math.sin(g) * stride * w;
    p.knL += Math.max(0, Math.cos(g)) * 0.85 * w + 0.08 * w;
    p.knR += Math.max(0, -Math.cos(g)) * 0.85 * w + 0.08 * w;
    p.ftL += -Math.max(0, Math.cos(g)) * 0.3 * w;
    p.ftR += -Math.max(0, -Math.cos(g)) * 0.3 * w;
    p.jump += Math.abs(Math.cos(g)) * 0.028 * w;
    p.hipsYaw += Math.sin(g) * 0.09 * w;
    p.spineY -= Math.sin(g) * 0.12 * w;
    p.spineZ += Math.cos(g) * 0.03 * w;
    p.spineX += 0.07 * w;
    p.headX -= 0.04 * w;
  }

  // ---------------------------------------------------------------- held prop (when the activity leaves the arms free)
  const armsBusy = USES_ARMS.has(d.activity);
  if (!armsBusy) {
    if (d.hold === 'both') {
      p.shLX = p.shRX = -0.75;
      p.shLZ = 0.28;
      p.shRZ = -0.28;
      p.elL = p.elR = -1.25;
    } else if (d.hold === 'right') {
      p.shRX = -0.4;
      p.shRZ = -0.12;
      p.elR = -1.25;
    }
    // arm swing
    const swing = Math.sin(d.gait) * 0.5 * w;
    if (d.hold !== 'both') {
      p.shLX += swing;
      if (d.hold !== 'right') p.shRX -= swing;
      p.elL -= 0.25 * w;
      if (d.hold !== 'right') p.elR -= 0.25 * w;
    }
    // idle hands drift a little
    p.shLX += n(0.4, 21) * 0.05 * (1 - w);
    p.shRX += n(0.37, 33) * 0.05 * (1 - w);
  }

  // ---------------------------------------------------------------- activity
  const t = d.actT;
  const dur = d.actDur;
  const e = envelope(t, dur, 0.35, 0.35);
  switch (d.activity) {
    case 'type': {
      // irregular key taps: noise above a threshold becomes a tap
      const tapL = Math.max(0, noise(time * 11, s + 1) - 0.35) * 1.6;
      const tapR = Math.max(0, noise(time * 12.3, s + 2) - 0.35) * 1.6;
      const pause = smooth(0.55, 0.8, noise(time * 0.35, s + 3)); // occasional pause to read
      p.shLX = -0.62 + tapL * 0.07 * (1 - pause);
      p.shRX = -0.62 + tapR * 0.07 * (1 - pause);
      p.shLZ = 0.28;
      p.shRZ = -0.28;
      p.shLY = -0.25;
      p.shRY = 0.25;
      p.elL = -1.05 - tapL * 0.1 * (1 - pause);
      p.elR = -1.05 - tapR * 0.1 * (1 - pause);
      p.spineX += 0.1 - pause * 0.08;
      p.headX += 0.06 + n(0.8, 4) * 0.04;
      p.headZ += pause * n(0.5, 5) * 0.08;
      break;
    }
    case 'read': {
      if (d.hold === 'both' || d.hold === 'right') {
        const flip = smooth(0.7, 0.85, noise(time * 0.5, s + 6));
        p.shLX = -0.95;
        p.shRX = -0.95 + flip * 0.25;
        p.shLZ = 0.3;
        p.shRZ = -0.3 - flip * 0.25;
        p.elL = p.elR = -1.35;
        p.headX += 0.28 + n(0.6, 7) * 0.05;
        p.headY += n(0.9, 8) * 0.1;
      } else {
        // reading a screen: lean back, hand on the mouse, scroll
        p.shRX = -0.55;
        p.shRZ = -0.25;
        p.elR = -1.0 + n(1.4, 9) * 0.1;
        p.shLX = -0.25;
        p.elL = -0.9;
        p.shLZ = 0.35;
        p.spineX -= 0.04;
        p.headX += 0.04;
        p.headZ += n(0.3, 10) * 0.07;
      }
      break;
    }
    case 'write': {
      const sx = noise(time * 2.6, s + 11);
      const sy = noise(time * 3.4, s + 12);
      const lift = smooth(0.75, 0.9, noise(time * 0.8, s + 13)); // pen lifts between words
      p.shRX = -1.95 + sy * 0.18 * e - lift * 0.1;
      p.shRZ = -0.25 + sx * 0.35 * e;
      p.elR = -0.45 - lift * 0.2;
      p.wrR = -0.3;
      p.shLZ = 0.55;
      p.shLX = 0.1;
      p.elL = -1.5;
      p.headX -= 0.12;
      p.headY += sx * 0.12 * e;
      p.spineY -= 0.08;
      break;
    }
    case 'point': {
      const beat = Math.sin(clamp(t / 0.4, 0, 1) * Math.PI) * 0.15;
      p.shRX = -1.55 * e - beat;
      p.shRZ = -0.15;
      p.elR = -0.08;
      p.shLZ = 0.5;
      p.elL = -1.45;
      p.spineX -= 0.04;
      break;
    }
    case 'inspect': {
      p.spineX += 0.32 * e;
      p.shRX = -1.55;
      p.shRZ = -0.1;
      p.elR = -1.35 + n(0.8, 14) * 0.08;
      p.shLX = 0.35;
      p.shLZ = 0.2;
      p.elL = -0.6;
      p.headX += 0.05;
      p.headY += noise(time * 0.6, s + 15) * 0.55 * e;
      p.headZ += n(0.4, 16) * 0.08;
      break;
    }
    case 'stamp': {
      // anticipation, strike, press, recover
      const raise = smooth(0, 0.38, t) * (1 - smooth(0.38, 0.5, t));
      const press = smooth(0.38, 0.5, t) * (1 - smooth(0.85, 1.2, t));
      p.shRX = -0.45 - raise * 2.1 - press * 0.55;
      p.shRZ = -0.15;
      p.elR = -0.4 - raise * 0.5 - press * 0.9;
      p.shLX = -0.5;
      p.shLZ = 0.35;
      p.elL = -1.2;
      p.spineX += -raise * 0.12 + press * 0.25;
      p.headX += press * 0.2;
      p.jump += raise * 0.02;
      break;
    }
    case 'celebrate': {
      const hop = Math.max(0, Math.sin(clamp(t / 0.5, 0, 1) * Math.PI)) * 0.2 + Math.max(0, Math.sin(clamp((t - 0.6) / 0.4, 0, 1) * Math.PI)) * 0.1;
      p.jump += hop * (1 - st);
      p.shLX = p.shRX = -2.7 * e;
      p.shLZ = 0.35 + Math.sin(time * 9) * 0.1;
      p.shRZ = -0.35 - Math.sin(time * 9 + 1) * 0.1;
      p.elL = p.elR = -0.3;
      p.spineX -= 0.08;
      p.headX -= 0.15;
      if (st < 0.5) {
        p.knL += hop * 1.2;
        p.knR += hop * 1.2;
        p.thLX -= hop * 0.6;
        p.thRX -= hop * 0.6;
      }
      break;
    }
    case 'frustrated': {
      const decay = 1 - smooth(0.4, dur || 2, t);
      p.shLX = p.shRX = -2.25 * e;
      p.shLZ = 0.85;
      p.shRZ = -0.85;
      p.elL = p.elR = -2.05;
      p.headY += Math.sin(t * 9) * 0.25 * decay;
      p.headX += 0.12;
      p.spineX += 0.18;
      break;
    }
    case 'think': {
      p.shRX = -1.05;
      p.shRZ = -0.2;
      p.elR = -2.15;
      p.shLX = -0.55;
      p.shLZ = 0.35;
      p.elL = -1.6;
      p.headZ += 0.14 + n(0.3, 17) * 0.05;
      p.headX -= 0.16;
      p.headY += n(0.25, 18) * 0.2;
      p.spineZ += 0.04;
      break;
    }
    case 'talk': {
      const a = noise(time * 1.6, s + 19);
      const b = noise(time * 1.9, s + 20);
      p.shLX = -0.55 + a * 0.35;
      p.shRX = -0.6 + b * 0.35;
      p.shLZ = 0.3 + Math.max(0, a) * 0.3;
      p.shRZ = -0.3 - Math.max(0, b) * 0.3;
      p.elL = -1.2 + a * 0.3;
      p.elR = -1.2 + b * 0.3;
      p.headX += noise(time * 2.4, s + 21) * 0.08;
      p.headZ += noise(time * 0.9, s + 22) * 0.06;
      break;
    }
    case 'give': {
      p.shRX = -1.3 * e;
      p.shLX = d.hold === 'both' ? -1.3 * e : -0.2;
      p.shRZ = -0.15;
      p.shLZ = 0.15;
      p.elR = p.elL = -0.25;
      p.spineX += 0.12 * e;
      break;
    }
    case 'receive': {
      const reach = 1 - smooth(0.45, 0.9, t);
      p.shLX = p.shRX = -0.75 - 0.55 * reach;
      p.shLZ = 0.28;
      p.shRZ = -0.28;
      p.elL = p.elR = -1.25 + reach * 0.95;
      p.spineX += 0.1 * reach;
      break;
    }
    case 'insert': {
      const push = smooth(0.2, 0.6, t) * (1 - smooth(0.85, 1.2, t));
      p.shLX = p.shRX = -1.0 - push * 0.4;
      p.shLZ = 0.2;
      p.shRZ = -0.2;
      p.elL = p.elR = -0.9 + push * 0.6;
      p.spineX += 0.22 * push;
      p.headX += 0.15;
      break;
    }
    case 'pickup':
    case 'putdown': {
      const bend = Math.sin(clamp(t / Math.max(0.6, dur), 0, 1) * Math.PI);
      p.spineX += 0.55 * bend;
      p.hipsY -= 0.04 * bend;
      p.thLX -= 0.35 * bend;
      p.thRX -= 0.35 * bend;
      p.knL += 0.5 * bend;
      p.knR += 0.5 * bend;
      p.shLX = p.shRX = -0.8 * bend - (d.hold === 'both' ? 0.6 : 0);
      p.shLZ = 0.22;
      p.shRZ = -0.22;
      p.elL = p.elR = -0.2 - (1 - bend) * 0.9;
      p.headX += 0.3 * bend;
      break;
    }
    case 'sip': {
      const sipping = smooth(0.2, 0.5, noise(time * 0.7, s + 23));
      p.shRX = -0.5 - sipping * 0.75;
      p.shRZ = -0.18;
      p.elR = -1.4 - sipping * 0.8;
      p.headX -= sipping * 0.18;
      break;
    }
    case 'shrug': {
      p.shLZ = 0.15 + 0.4 * e;
      p.shRZ = -0.15 - 0.4 * e;
      p.shLY = -0.6 * e;
      p.shRY = 0.6 * e;
      p.elL = p.elR = -1.4 * e;
      p.shLX = p.shRX = -0.3 * e;
      p.headZ += 0.2 * e;
      p.jump += 0.015 * e;
      break;
    }
    case 'nod': {
      p.headX += 0.1 + Math.sin(t * 7) * 0.2 * (1 - smooth(0.4, dur || 1, t));
      break;
    }
    case 'stretch': {
      const side = Math.sin(clamp(t / Math.max(1, dur), 0, 1) * Math.PI * 2);
      p.shLX = p.shRX = -2.9 * e;
      p.shLZ = 0.1;
      p.shRZ = -0.1;
      p.elL = p.elR = -0.2;
      p.spineX -= 0.15 * e;
      p.spineZ += side * 0.22 * e;
      p.jump += 0.03 * e;
      p.headX -= 0.2 * e;
      break;
    }
    case 'lookAround': {
      p.headY += noise(time * 0.7, s + 24) * 0.85;
      p.headX += noise(time * 0.5, s + 25) * 0.15;
      p.spineY += noise(time * 0.7, s + 24) * 0.2;
      break;
    }
    case 'browse': {
      const along = noise(time * 0.5, s + 26);
      p.shRX = -1.75 + along * 0.3;
      p.shRZ = -0.2 + along * 0.15;
      p.elR = -0.5;
      p.headX -= 0.2;
      p.headY += along * 0.25;
      break;
    }
    case 'wave': {
      p.shRX = -2.4 * e;
      p.shRZ = -0.35;
      p.elR = -0.5 + Math.sin(t * 10) * 0.45;
      p.shRY = 0.4;
      break;
    }
    case 'idle':
    default:
      break;
  }

  // ---------------------------------------------------------------- gaze (looking at things and people)
  const yaw = clamp(d.lookYaw, -1.6, 1.6);
  p.headY += clamp(yaw, -0.95, 0.95);
  p.spineY += clamp(yaw - clamp(yaw, -0.95, 0.95), -0.6, 0.6) + yaw * 0.12;
  p.headX += clamp(d.lookPitch, -0.5, 0.6);

  // mood colours the posture
  if (d.mood === 'sad' || d.mood === 'worried') {
    p.spineX += 0.06;
    p.headX += 0.06;
  } else if (d.mood === 'proud') {
    p.spineX -= 0.05;
    p.headX -= 0.05;
  }
}
