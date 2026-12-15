/**
 * A vinyl-toy character: sculpted lathe body parts on a joint hierarchy, 3D eyes that blink and
 * follow the gaze, a face painted on the head (brows, mouth, blush) that changes with the mood
 * and while talking, and role outfits and accessories.
 *
 * The character does not decide anything: the actor feeds it a Drive each frame and the pose
 * layers in poses.ts turn that into body language.
 */
import * as THREE from 'three';
import type { AgentId } from '../agents';

/** The four agents plus the red-team attacker who runs lab simulations. */
export type CharacterId = AgentId | 'hacker';
import type { Mood, PropKind } from '../planner';
import { composePose, emptyPose, isSnappy, noise, POSE_KEYS, type Drive, type Pose } from './poses';
import { buildProp, GRIP } from './props';
import { blobShadow, canvasTexture, fabric, outfitTexture, shade, type Emblem } from './textures';

/** Fine strands running from the crown, so hair reads as hair rather than a helmet. */
function hairTexture(color: string): THREE.CanvasTexture {
  return canvasTexture(512, 256, (ctx, w, h) => {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
    let s = 3;
    const rnd = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
    for (let i = 0; i < 900; i++) {
      const x = rnd() * w;
      ctx.strokeStyle = rnd() > 0.5 ? shade(color, 0.12) : shade(color, -0.1);
      ctx.globalAlpha = 0.35 + rnd() * 0.4;
      ctx.lineWidth = 1 + rnd() * 2;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.quadraticCurveTo(x + (rnd() - 0.5) * 30, h * 0.5, x + (rnd() - 0.5) * 24, h);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  });
}
import { lathe, limb, mesh, pebble, plastic, roundedBox, slab, vinyl } from './shapes';

interface Look {
  skin: string;
  shirt: string;
  trousers: string;
  shoe: string;
  sole: string;
  emblem: Emblem;
  emblemColor: string;
  collar: 'v' | 'crew' | 'blazer' | 'hoodie';
  trim: string;
  hair: string;
  sleeves: 'short' | 'long';
}

const LOOKS: Record<CharacterId, Look> = {
  hacker: {
    skin: '#8d93a8', shirt: '#1b1e27', trousers: '#15171d', shoe: '#2b2f3a', sole: '#ff4d4f',
    emblem: 'code', emblemColor: '#ff4d4f', collar: 'hoodie', trim: '#ff4d4f', hair: '#14161c', sleeves: 'long',
  },
  analyst: {
    skin: '#e5484d', shirt: '#f1e3c8', trousers: '#3b3f52', shoe: '#f4f4f4', sole: '#e5484d',
    emblem: 'eye', emblemColor: '#c43c40', collar: 'v', trim: '#c43c40', hair: '#3b2a22', sleeves: 'long',
  },
  detection: {
    skin: '#30a46c', shirt: '#2f3a3f', trousers: '#262b33', shoe: '#ffffff', sole: '#30a46c',
    emblem: 'radar', emblemColor: '#5fe3a1', collar: 'hoodie', trim: '#5fe3a1', hair: '#1f2a24', sleeves: 'long',
  },
  engineer: {
    skin: '#3e63dd', shirt: '#e9edf5', trousers: '#2b3550', shoe: '#ffffff', sole: '#3e63dd',
    emblem: 'code', emblemColor: '#3e63dd', collar: 'hoodie', trim: '#9fb4f7', hair: '#26304a', sleeves: 'long',
  },
  judge: {
    skin: '#f5b417', shirt: '#24324f', trousers: '#1c2438', shoe: '#2d2d2d', sole: '#f5b417',
    emblem: 'scales', emblemColor: '#f5c84a', collar: 'blazer', trim: '#f4f1ea', hair: '#5b3a1e', sleeves: 'long',
  },
};

const HEAD_R = 0.29;
const HEAD_H = 0.54;
const HEAD_P = 2.3;
const HEAD_BULGE = 0.05;
const HEAD_SX = 1.04;
const HEAD_SZ = 0.96;

function headRadiusAt(y: number): number {
  const yn = Math.max(-1, Math.min(1, (2 * y) / HEAD_H));
  const t = Math.acos(-yn) / Math.PI;
  let r = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(yn), HEAD_P)), 1 / HEAD_P);
  r *= 1 + HEAD_BULGE * Math.sin(t * Math.PI) * (1 - t) * 1.4;
  return r * HEAD_R;
}

/** Point on the head surface at a given yaw (0 = front) and height. */
function headPoint(yaw: number, y: number, inset = 1): THREE.Vector3 {
  const r = headRadiusAt(y) * inset;
  return new THREE.Vector3(Math.sin(yaw) * r * HEAD_SX, y, Math.cos(yaw) * r * HEAD_SZ);
}

/** Texture coordinates (pixels) of a head point, for painting the face. */
function faceUV(yaw: number, y: number, w: number, h: number): [number, number] {
  const t = Math.acos(-Math.max(-1, Math.min(1, (2 * y) / HEAD_H))) / Math.PI;
  return [(0.5 + yaw / (Math.PI * 2)) * w, (1 - t) * h];
}

/**
 * Hair as one smooth shell hugging the skull. `hairline(phi)` gives, for each direction around the
 * head (0 = face, +pi/2 = the character's left), how far down the hair reaches (t: 0 chin, 1 crown).
 */
function hairShell(hairline: (phi: number) => number, scale: number): THREE.BufferGeometry {
  const U = 64;
  const V = 18;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= U; i++) {
    const phi = -Math.PI + (i / U) * Math.PI * 2;
    const lo = hairline(phi);
    for (let j = 0; j <= V; j++) {
      const t = 1 - (j / V) * (1 - lo);
      const y = -Math.cos(t * Math.PI) * (HEAD_H / 2);
      // a little extra volume at the crown, tapering to the hairline
      const puff = 1 + (scale - 1) * (0.6 + 0.8 * Math.sin(((1 - j / V) * Math.PI) / 2));
      const r = Math.max(0.004, headRadiusAt(y)) * puff;
      pos.push(Math.sin(phi) * r * HEAD_SX, y * (1 + (scale - 1) * 0.6), Math.cos(phi) * r * HEAD_SZ);
      uv.push(i / U, 1 - j / V);
    }
  }
  for (let i = 0; i < U; i++) {
    for (let j = 0; j < V; j++) {
      const a = i * (V + 1) + j;
      const b = (i + 1) * (V + 1) + j;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const backness = (phi: number) => (1 - Math.cos(phi)) / 2;
const bump = (phi: number, at: number, width: number) => Math.exp(-(((phi - at) / width) ** 2));

class FacePainter {
  readonly texture: THREE.CanvasTexture;
  private ctx: CanvasRenderingContext2D | null;
  private key = '';
  constructor(private skin: string) {
    this.texture = canvasTexture(1024, 512, () => undefined);
    this.ctx = (this.texture.image as HTMLCanvasElement).getContext('2d');
  }

  paint(mood: Mood, mouth: number) {
    const key = `${mood}:${mouth}`;
    if (key === this.key || !this.ctx) return;
    this.key = key;
    const ctx = this.ctx;
    const W = 1024;
    const H = 512;
    ctx.fillStyle = this.skin;
    ctx.fillRect(0, 0, W, H);
    // gentle shading towards the crown and the chin
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, 'rgba(255,255,255,0.10)');
    g.addColorStop(0.55, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.10)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    const dark = shade(this.skin, -0.38);
    // blush
    for (const side of [-1, 1]) {
      const [bx, by] = faceUV(side * 0.62, -0.075, W, H);
      const rg = ctx.createRadialGradient(bx, by, 2, bx, by, 34);
      rg.addColorStop(0, 'rgba(255,160,170,0.55)');
      rg.addColorStop(1, 'rgba(255,160,170,0)');
      ctx.fillStyle = rg;
      ctx.fillRect(bx - 40, by - 40, 80, 80);
    }
    // brows
    ctx.strokeStyle = dark;
    ctx.lineCap = 'round';
    ctx.lineWidth = 11;
    for (const side of [-1, 1]) {
      const [cx, cy] = faceUV(side * 0.36, 0.085, W, H);
      let inner = 0;
      let outer = 0;
      let lift = 0;
      if (mood === 'focused') {
        inner = 7;
        outer = -3;
      } else if (mood === 'worried' || mood === 'sad') {
        inner = -9;
        outer = 4;
      } else if (mood === 'surprised') {
        lift = -12;
      } else if (mood === 'happy' || mood === 'proud') {
        lift = -5;
      }
      // side -1 is the character's right (viewer's left)
      const innerX = cx - side * 22;
      const outerX = cx + side * 22;
      ctx.beginPath();
      ctx.moveTo(innerX, cy + lift + inner);
      ctx.quadraticCurveTo(cx, cy + lift - 8, outerX, cy + lift + outer);
      ctx.stroke();
    }
    // mouth
    const [mx, my] = faceUV(0, -0.13, W, H);
    ctx.fillStyle = '#5a1d24';
    ctx.strokeStyle = '#4a171d';
    ctx.lineWidth = 8;
    if (mouth > 0) {
      const open = mouth === 1 ? 10 : 18;
      ctx.beginPath();
      ctx.ellipse(mx, my, 18, open, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#e66b7a';
      ctx.beginPath();
      ctx.ellipse(mx, my + open * 0.45, 11, open * 0.4, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (mood === 'happy') {
      ctx.beginPath();
      ctx.moveTo(mx - 30, my - 6);
      ctx.quadraticCurveTo(mx, my + 40, mx + 30, my - 6);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#e66b7a';
      ctx.beginPath();
      ctx.ellipse(mx, my + 14, 13, 6, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (mood === 'surprised') {
      ctx.beginPath();
      ctx.ellipse(mx, my, 11, 14, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (mood === 'worried' || mood === 'sad') {
      ctx.beginPath();
      ctx.moveTo(mx - 20, my + 8);
      ctx.quadraticCurveTo(mx, my - 10, mx + 20, my + 8);
      ctx.stroke();
    } else if (mood === 'focused') {
      ctx.beginPath();
      ctx.moveTo(mx - 14, my);
      ctx.lineTo(mx + 14, my + 1);
      ctx.stroke();
    } else if (mood === 'proud') {
      ctx.beginPath();
      ctx.moveTo(mx - 20, my);
      ctx.quadraticCurveTo(mx + 4, my + 18, mx + 24, my - 6);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(mx - 18, my - 2);
      ctx.quadraticCurveTo(mx, my + 14, mx + 18, my - 2);
      ctx.stroke();
    }
    this.texture.needsUpdate = true;
  }
}

interface Eye {
  group: THREE.Group;
  pupil: THREE.Object3D;
}

export class Character {
  readonly id: CharacterId;
  readonly root = new THREE.Group();
  /** Point above the head where name tags and speech bubbles attach. */
  readonly labelAnchor = new THREE.Object3D();
  readonly pickTargets: THREE.Object3D[] = [];

  private j: Record<string, THREE.Object3D> = {};
  private pose: Pose = emptyPose();
  private target: Pose = emptyPose();
  private face: FacePainter;
  private eyes: Eye[] = [];
  private blinkAt = 1 + Math.random() * 3;
  private blinkT = -1;
  private doubleBlink = false;
  private handAnchor = new THREE.Group();
  private bothAnchor = new THREE.Group();
  private held: { kind: PropKind; obj: THREE.Object3D } | null = null;
  private shadow: THREE.Mesh;
  private squash = 0;

  constructor(id: CharacterId) {
    this.id = id;
    const L = LOOKS[id];
    this.root.name = `agent:${id}`;
    const skin = vinyl(L.skin);
    const outfit = vinyl(L.shirt, {
      map: outfitTexture({ shirt: L.shirt, trousers: L.trousers, emblem: L.emblem, emblemColor: L.emblemColor, collar: L.collar, trim: L.trim }),
      roughness: 0.55,
      clearcoat: 0.25,
    });
    const sleeve = vinyl(L.shirt, { roughness: 0.55, clearcoat: 0.25 });
    const trousers = vinyl(L.trousers, { roughness: 0.6, clearcoat: 0.2 });
    const shoeMat = vinyl(L.shoe, { roughness: 0.3 });
    const soleMat = vinyl(L.sole, { roughness: 0.4 });
    const hairMat = new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      map: hairTexture(L.hair),
      roughness: 0.55,
      clearcoat: 0.25,
      clearcoatRoughness: 0.4,
      sheen: 0.6,
      sheenColor: new THREE.Color(shade(L.hair, 0.35)),
      sheenRoughness: 0.35,
    });

    // ------------------------------------------------------------- skeleton
    const hips = this.joint('hips', this.root, 0, 0.41, 0);
    const spine = this.joint('spine', hips, 0, 0, 0);
    const torso = mesh(
      lathe([[0, -0.11], [0.12, -0.105], [0.17, -0.06], [0.19, 0.0], [0.205, 0.08], [0.205, 0.16], [0.19, 0.25], [0.16, 0.32], [0.11, 0.36], [0.05, 0.375], [0.0, 0.378]], 44),
      outfit,
    );
    torso.scale.set(1, 1, 0.86);
    spine.add(torso);
    this.pickTargets.push(torso);

    const neck = this.joint('neck', spine, 0, 0.36, 0);
    neck.add(mesh(limb(0.07, 0.07, 0.04), skin));

    // ------------------------------------------------------------- head
    this.face = new FacePainter(L.skin);
    this.face.paint('neutral', 0);
    const headMat = vinyl(L.skin, { map: this.face.texture });
    const head = this.joint('head', neck, 0, 0.02, 0);
    const skull = mesh(pebble(HEAD_R, HEAD_H, { power: HEAD_P, bulge: HEAD_BULGE }), headMat);
    skull.scale.set(HEAD_SX, 1, HEAD_SZ);
    const headCenter = new THREE.Group();
    headCenter.position.y = HEAD_H / 2 - 0.01;
    head.add(headCenter);
    headCenter.add(skull);
    this.pickTargets.push(skull);

    // ears
    for (const side of [-1, 1]) {
      const ear = mesh(pebble(0.05, 0.085, { power: 2 }), skin);
      ear.scale.set(0.55, 1, 1);
      const p = headPoint(side * (Math.PI / 2), 0.0, 0.97);
      ear.position.copy(p);
      headCenter.add(ear);
    }
    // eyes: white dome, dark pupil, highlight
    const white = vinyl('#ffffff', { roughness: 0.2 });
    const pupilMat = new THREE.MeshPhysicalMaterial({ color: '#16161f', roughness: 0.12, clearcoat: 1 });
    const glint = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    for (const side of [-1, 1]) {
      const yaw = side * 0.36;
      const group = new THREE.Group();
      group.position.copy(headPoint(yaw, -0.02, 0.975));
      group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(Math.sin(yaw) * 1.1, 0.06, Math.cos(yaw)).normalize());
      const sclera = mesh(pebble(0.058, 0.08, { power: 2.1 }), white, { cast: false });
      sclera.scale.set(1, 1, 0.32);
      const pupil = new THREE.Group();
      const iris = mesh(pebble(0.038, 0.054, { power: 2.1 }), pupilMat, { cast: false });
      iris.scale.set(1, 1, 0.3);
      iris.position.z = 0.012;
      const hl = new THREE.Mesh(new THREE.CircleGeometry(0.011, 14), glint);
      hl.position.set(0.012, 0.015, 0.025);
      const hl2 = new THREE.Mesh(new THREE.CircleGeometry(0.005, 10), glint);
      hl2.position.set(-0.01, -0.012, 0.025);
      pupil.add(iris, hl, hl2);
      group.add(sclera, pupil);
      headCenter.add(group);
      this.eyes.push({ group, pupil });
    }
    // nose: a tiny bump
    const nose = mesh(pebble(0.022, 0.026, { power: 2 }), skin, { cast: false });
    nose.position.copy(headPoint(0, -0.07, 1.0));
    nose.scale.set(1.2, 1, 0.7);
    headCenter.add(nose);

    this.addHair(id, headCenter, hairMat, L);

    // ------------------------------------------------------------- arms
    for (const side of ['L', 'R'] as const) {
      const sx = side === 'L' ? 1 : -1;
      const sh = this.joint(`sh${side}`, spine, sx * 0.19, 0.29, 0);
      sh.add(mesh(pebble(0.07, 0.11, { power: 2.2 }), sleeve)); // shoulder cap
      const upper = mesh(limb(0.06, 0.054, 0.12), sleeve);
      sh.add(upper);
      const el = this.joint(`el${side}`, sh, 0, -0.12, 0);
      el.add(mesh(limb(0.054, 0.05, 0.1), L.sleeves === 'long' ? sleeve : skin));
      const cuff = mesh(new THREE.TorusGeometry(0.048, 0.012, 10, 20), vinyl(shade(L.shirt, -0.1), { roughness: 0.6, clearcoat: 0.2 }));
      cuff.rotation.x = Math.PI / 2;
      cuff.position.y = -0.1;
      el.add(cuff);
      const wr = this.joint(`wr${side}`, el, 0, -0.11, 0);
      const hand = mesh(pebble(0.052, 0.1, { power: 2.3, bulge: 0.12 }), skin);
      hand.scale.set(0.9, 1, 0.72);
      hand.position.y = -0.045;
      const thumb = mesh(limb(0.019, 0.017, 0.035), skin);
      thumb.position.set(0, -0.02, 0.03);
      thumb.rotation.set(-0.9, 0, sx * 0.3);
      wr.add(hand, thumb);
      if (side === 'R') {
        this.handAnchor.position.set(0, -0.07, 0.03);
        wr.add(this.handAnchor);
      }
    }
    this.bothAnchor.position.set(0, 0.14, 0.27);
    spine.add(this.bothAnchor);

    // ------------------------------------------------------------- legs
    for (const side of ['L', 'R'] as const) {
      const sx = side === 'L' ? 1 : -1;
      const th = this.joint(`th${side}`, hips, sx * 0.088, -0.03, 0);
      th.add(mesh(limb(0.075, 0.066, 0.15), trousers));
      const kn = this.joint(`kn${side}`, th, 0, -0.15, 0);
      kn.add(mesh(limb(0.066, 0.058, 0.13), trousers));
      const ft = this.joint(`ft${side}`, kn, 0, -0.14, 0);
      const shoe = mesh(pebble(0.068, 0.11, { power: 2.4 }), shoeMat);
      shoe.scale.set(1, 0.75, 1.45);
      shoe.position.set(0, -0.025, 0.04);
      const sole = mesh(lathe([[0, 0], [0.068, 0], [0.072, 0.012], [0, 0.014]], 28), soleMat);
      sole.scale.set(1, 1, 1.45);
      sole.position.set(0, -0.075, 0.04);
      ft.add(shoe, sole);
    }

    this.labelAnchor.position.set(0, 1.55, 0);
    this.root.add(this.labelAnchor);

    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(0.85, 0.85), new THREE.MeshBasicMaterial({ map: blobShadow(), transparent: true, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.006;
    this.root.add(this.shadow);
    for (const t of this.pickTargets) t.userData.agent = id;
    this.root.traverse((o) => (o.userData.agent = id));
  }

  private joint(name: string, parent: THREE.Object3D, x: number, y: number, z: number): THREE.Group {
    const g = new THREE.Group();
    g.name = name;
    g.position.set(x, y, z);
    parent.add(g);
    this.j[name] = g;
    return g;
  }

  private addHair(id: CharacterId, head: THREE.Object3D, hairMat: THREE.Material, L: Look) {
    const capProfile = (from: number, scale: number): [number, number][] => {
      const pts: [number, number][] = [];
      for (let i = 0; i <= 14; i++) {
        const t = from + ((1 - from) * i) / 14;
        const y = -Math.cos(t * Math.PI) * (HEAD_H / 2);
        pts.push([headRadiusAt(y) * scale, y * (1 + (scale - 1) * 0.6)]);
      }
      return pts;
    };
    const shell = (hairline: (phi: number) => number, scale = 1.03) => {
      const m = mesh(hairShell(hairline, scale), hairMat);
      head.add(m);
      return m;
    };
    if (id === 'hacker') {
      // hood up: a fabric shell that frames the face and covers the ears and the back of the head
      const hoodMat = new THREE.MeshStandardMaterial({ map: fabric('#1b1e27'), roughness: 0.92 });
      const hood = mesh(hairShell((phi) => 0.7 - 0.52 * backness(phi) ** 0.6, 1.16), hoodMat);
      head.add(hood);
      const rim = mesh(new THREE.TorusGeometry(HEAD_R * 0.93, 0.03, 10, 40, Math.PI * 1.1), vinyl('#ff4d4f', { roughness: 0.5 }), { cast: false });
      rim.rotation.set(0.15, 0, Math.PI * 0.95 - Math.PI * 0.55);
      rim.position.set(0, 0.03, HEAD_R * 0.62);
      head.add(rim);
      // dark visor glasses
      const visor = mesh(roundedBox(0.3, 0.07, 0.03, 0.03), new THREE.MeshPhysicalMaterial({ color: '#10131b', roughness: 0.1, clearcoat: 1, metalness: 0.3 }), { cast: false });
      visor.position.copy(headPoint(0, -0.01, 1.04));
      head.add(visor);
      this.addHood(L, '#1b1e27');
      return;
    }
    if (id === 'analyst') {
      // full at the back, side-swept bangs over the left brow
      shell((phi) => 0.645 - 0.23 * backness(phi) ** 1.3 - 0.075 * bump(phi, 0.45, 0.55) + 0.02 * bump(phi, -0.5, 0.4));
      // round glasses
      const frame = plastic('#2a1d17', 0.3);
      for (const side of [-1, 1]) {
        const rim = mesh(new THREE.TorusGeometry(0.058, 0.008, 10, 28), frame, { cast: false });
        const p = headPoint(side * 0.36, -0.02, 1.07);
        rim.position.copy(p);
        rim.lookAt(p.clone().multiplyScalar(2));
        head.add(rim);
      }
      const bridge = mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.08, 8), frame, { cast: false });
      bridge.position.copy(headPoint(0, 0.0, 1.06));
      bridge.rotation.z = Math.PI / 2;
      head.add(bridge);
    } else if (id === 'detection') {
      shell((phi) => 0.63 - 0.18 * backness(phi) ** 1.4, 1.024);
      // headset: band, ear cups, mic boom
      const headband = mesh(new THREE.TorusGeometry(HEAD_R * 1.12, 0.018, 12, 40, Math.PI), plastic('#1d2327', 0.35));
      headband.position.y = 0.02;
      head.add(headband);
      for (const side of [-1, 1]) {
        const cup = mesh(lathe([[0, 0], [0.06, 0], [0.065, 0.02], [0.06, 0.045], [0, 0.05]], 24), plastic('#1d2327', 0.35));
        cup.rotation.z = side * -Math.PI / 2;
        cup.position.set(side * HEAD_R * HEAD_SX * 0.98, 0.0, 0);
        head.add(cup);
        const pad = mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.006, 20), vinyl(L.emblemColor, { roughness: 0.3 }), { cast: false });
        pad.rotation.z = Math.PI / 2;
        pad.position.set(side * (HEAD_R * HEAD_SX + 0.045), 0, 0);
        head.add(pad);
      }
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-HEAD_R * HEAD_SX - 0.03, -0.02, 0.0),
        new THREE.Vector3(-HEAD_R * 0.95, -0.12, 0.12),
        new THREE.Vector3(-0.08, -0.15, HEAD_R * 0.95),
      ]);
      head.add(mesh(new THREE.TubeGeometry(curve, 16, 0.008, 8), plastic('#1d2327', 0.35), { cast: false }));
      const mic = mesh(pebble(0.02, 0.035, { power: 2 }), plastic('#1d2327', 0.3), { cast: false });
      mic.position.set(-0.08, -0.15, HEAD_R * 0.97);
      mic.rotation.z = Math.PI / 2;
      head.add(mic);
      this.addHood(L, '#262f34');
    } else if (id === 'engineer') {
      // knitted beanie with a folded band
      const knit = fabric('#2a3550');
      const beanieMat = new THREE.MeshStandardMaterial({ map: knit, roughness: 0.9 });
      const beanie = mesh(lathe(capProfile(0.63, 1.09), 40), beanieMat);
      beanie.scale.set(HEAD_SX, 1.06, HEAD_SZ);
      head.add(beanie);
      shell((phi) => 0.62 - 0.14 * backness(phi) ** 1.2, 1.02); // hair showing below the beanie
      const y0 = -Math.cos(0.63 * Math.PI) * (HEAD_H / 2) * 1.06;
      const fold = mesh(new THREE.TorusGeometry(headRadiusAt(y0) * 1.08, 0.035, 12, 40), new THREE.MeshStandardMaterial({ map: knit, roughness: 0.9, color: '#d7dcf2' }));
      fold.rotation.x = Math.PI / 2;
      fold.scale.set(HEAD_SX, HEAD_SZ, 1);
      fold.position.y = y0;
      head.add(fold);
      this.addHood(L, '#d9dfeb');
    } else {
      // neat side part: the fringe sweeps over the right brow
      shell((phi) => 0.645 - 0.2 * backness(phi) ** 1.3 - 0.05 * bump(phi, -0.55, 0.5));
      const quiff = mesh(pebble(0.12, 0.09, { power: 2.4 }), hairMat);
      quiff.position.copy(headPoint(-0.25, 0.235, 0.92));
      quiff.rotation.set(-0.5, -0.3, 0.25);
      quiff.scale.set(1.2, 0.8, 0.8);
      head.add(quiff);
      // bow tie under the chin
      const bowMat = vinyl('#9b1c31', { roughness: 0.35 });
      const bow = new THREE.Group();
      for (const side of [-1, 1]) {
        const s = new THREE.Shape();
        s.moveTo(0, 0);
        s.quadraticCurveTo(side * 0.05, 0.045, side * 0.075, 0.03);
        s.lineTo(side * 0.075, -0.03);
        s.quadraticCurveTo(side * 0.05, -0.045, 0, 0);
        const wing = mesh(new THREE.ExtrudeGeometry(s, { depth: 0.02, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.006, bevelSegments: 2 }), bowMat);
        bow.add(wing);
      }
      const knot = mesh(pebble(0.018, 0.035, { power: 2 }), bowMat);
      knot.position.z = 0.012;
      bow.add(knot);
      bow.position.set(0, 0.345, 0.15);
      this.j.spine.add(bow);
      // judge's badge
      const badge = mesh(slab(0.05, 0.06, 0.008, 0.015), new THREE.MeshStandardMaterial({ color: '#e7c35a', metalness: 0.8, roughness: 0.25 }));
      badge.position.set(-0.12, 0.22, 0.165);
      badge.rotation.y = -0.45;
      this.j.spine.add(badge);
    }
  }

  private addHood(L: Look, color: string) {
    const hood = mesh(new THREE.TorusGeometry(0.17, 0.06, 14, 30, Math.PI * 1.25), vinyl(color, { roughness: 0.6, clearcoat: 0.2 }));
    hood.rotation.set(Math.PI / 2 + 0.25, 0, Math.PI * 0.875 + Math.PI / 2);
    hood.position.set(0, 0.35, -0.04);
    hood.scale.set(1, 1.0, 0.9);
    this.j.spine.add(hood);
    void L;
  }

  // ---------------------------------------------------------------- props
  hold(kind: PropKind | null) {
    if (this.held?.kind === kind) return;
    if (this.held) {
      this.held.obj.removeFromParent();
      this.held = null;
    }
    if (!kind) return;
    const obj = buildProp(kind);
    (GRIP[kind] === 'both' ? this.bothAnchor : this.handAnchor).add(obj);
    this.held = { kind, obj };
  }

  get holding(): PropKind | null {
    return this.held?.kind ?? null;
  }

  get grip(): 'none' | 'right' | 'both' {
    return this.held ? GRIP[this.held.kind] : 'none';
  }

  /** A little squash on impact (stamps landing, hops). */
  bump(amount = 1) {
    this.squash = Math.max(this.squash, amount);
  }

  // ---------------------------------------------------------------- per frame
  update(dt: number, drive: Drive, time: number) {
    composePose(this.target, drive, time);
    const rate = isSnappy(drive) ? 22 : 9;
    const k = 1 - Math.exp(-rate * dt);
    for (const key of POSE_KEYS) this.pose[key] += (this.target[key] - this.pose[key]) * k;
    const p = this.pose;
    const j = this.j;
    j.hips.position.set(0, 0.41 + p.hipsY + p.jump, p.hipsZ);
    j.hips.rotation.set(p.hipsX, p.hipsYaw, 0);
    j.spine.rotation.set(p.spineX, p.spineY, p.spineZ);
    j.head.rotation.set(p.headX, p.headY, p.headZ, 'YXZ');
    j.shL.rotation.set(p.shLX, p.shLY, p.shLZ);
    j.shR.rotation.set(p.shRX, p.shRY, p.shRZ);
    j.elL.rotation.set(p.elL, 0, 0);
    j.elR.rotation.set(p.elR, 0, 0);
    j.wrL.rotation.set(p.wrL, 0, 0);
    j.wrR.rotation.set(p.wrR, 0, 0);
    j.thL.rotation.set(p.thLX, 0, p.thLZ);
    j.thR.rotation.set(p.thRX, 0, p.thRZ);
    j.knL.rotation.set(p.knL, 0, 0);
    j.knR.rotation.set(p.knR, 0, 0);
    // keep the feet flat on the floor
    j.ftL.rotation.set(-(p.thLX + p.knL) + p.ftL, 0, 0);
    j.ftR.rotation.set(-(p.thRX + p.knR) + p.ftR, 0, 0);

    // squash and stretch
    this.squash = Math.max(0, this.squash - dt * 4);
    const sq = Math.sin(this.squash * Math.PI) * 0.06;
    j.spine.scale.set(1 + sq, 1 - sq, 1 + sq);

    this.shadow.scale.setScalar(1 - Math.min(0.4, p.jump * 2));

    // eyes: blink, gaze, mood
    this.blinkAt -= dt;
    if (this.blinkAt <= 0 && this.blinkT < 0) {
      this.blinkT = 0;
      this.doubleBlink = Math.random() < 0.18;
    }
    let lid = 1;
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      const len = 0.14;
      const phase = this.blinkT / len;
      lid = phase < 1 ? Math.abs(Math.cos(phase * Math.PI)) * 0.9 + 0.1 : 1;
      if (phase >= 1) {
        if (this.doubleBlink) {
          this.doubleBlink = false;
          this.blinkT = -1;
          this.blinkAt = 0.12;
        } else {
          this.blinkT = -1;
          this.blinkAt = 2.2 + Math.random() * 4;
        }
      }
    }
    const moodLid = drive.mood === 'happy' ? 0.62 : drive.mood === 'focused' ? 0.8 : drive.mood === 'surprised' ? 1.15 : drive.mood === 'sad' ? 0.75 : 1;
    const gx = Math.max(-1, Math.min(1, (drive.lookYaw - p.headY) * 0.8)) * 0.013 + noise(time * 0.9, drive.seed + 40) * 0.003;
    const gy = Math.max(-1, Math.min(1, -(drive.lookPitch - p.headX) * 0.8)) * 0.01;
    for (const e of this.eyes) {
      e.group.scale.y = lid * moodLid;
      e.pupil.position.set(gx, gy, 0);
    }
    // mouth: talking chatter from noise, otherwise the mood
    const mouth = drive.talking ? Math.max(0, Math.round((noise(time * 9, drive.seed + 41) + 0.3) * 1.4)) : 0;
    this.face.paint(drive.mood, Math.min(2, mouth));
  }

  dispose() {
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    });
  }
}
