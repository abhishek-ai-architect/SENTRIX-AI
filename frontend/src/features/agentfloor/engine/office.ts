/**
 * The cyber-security office: a cut-away diorama with wood floor and two walls, four workstations
 * with live monitors and matching wall displays, the threat board, the sandbox racks, the
 * approval tray under the pipeline status wall, a meeting table, coffee corner, bookshelf, plants.
 *
 * Interactive pieces (screens, sticky notes, tray, rack LEDs, spawned props, stamp marks) are
 * exposed through the returned handle; everything else is static.
 */
import * as THREE from 'three';
import type { AgentId } from '../agents';
import { FIXTURES, HOME, RED_TEAM, ROOM, SPOTS, type Vec2 } from '../layout';
import type { PropKind, ScreenId } from '../planner';
import { buildProp } from './props';
import { Screen, StatusBoard } from './screens';
import {
  blobShadow,
  bookSpines,
  canvasTexture,
  fabric,
  labelTexture,
  librarySpines,
  paintedWall,
  roundRect,
  rugTexture,
  stickyTexture,
  windowView,
  woodFloor,
} from './textures';
import { glass, lathe, limb, matte, mesh, metal, pebble, plastic, roundedBox, screenMat, slab, vinyl } from './shapes';

export type SpawnSpot = 'intake' | 'tray' | 'engineerDesk';

/** Sticky colours by what the threat's note says. */
export type StickyTone = 'new' | 'known' | 'ready' | 'approval' | 'learning';
const STICKY_COLORS: Record<StickyTone, string> = {
  new: '#ffb3c1',
  known: '#d0bfff',
  ready: '#b2f2bb',
  approval: '#ffe066',
  learning: '#a5d8ff',
};

export type RackState = 'idle' | 'running' | 'pass' | 'fail' | 'alert';

export interface OfficeHandle {
  group: THREE.Group;
  screens: Record<Exclude<ScreenId, 'status'>, Screen>;
  status: StatusBoard;
  /** World points agents look at. */
  look: Record<string, THREE.Vector3>;
  chairs: Record<AgentId, THREE.Object3D>;
  addSticky(key: string, name: string, tone: StickyTone, tag: string, instant?: boolean): void;
  clearStickies(): void;
  setTray(state: 'empty' | 'waiting' | 'approved' | 'rejected' | 'review'): void;
  setRack(state: RackState): void;
  /** Label the library shelves with the knowledge documents (redrawn live). */
  setLibrary(docs: { title: string; status: string }[]): void;
  /** Light the red-team desk lamp while an attack simulation is active. */
  setRedTeam(active: boolean): void;
  spawn(prop: PropKind, spot: SpawnSpot): void;
  /** Post an alert email at the outbox: it flies off when sent, bounces back when refused. */
  mail(severity: string, outcome: 'sent' | 'failed'): void;
  clearSpawn(spot: SpawnSpot): void;
  stampMark(passed: boolean): void;
  clearStamps(): void;
  setChair(agent: AgentId, occupied: boolean): void;
  update(dt: number, time: number): void;
}

const v3 = (p: Vec2, y = 0) => new THREE.Vector3(p[0], y, p[1]);

const DESK_H = 0.55;

const ACCENT: Record<AgentId, string> = { analyst: '#ff6b6e', detection: '#4cc38a', engineer: '#6e8ff5', judge: '#ffc53d' };
const SCREEN_LABEL: Record<AgentId, string> = { analyst: 'Threat Analyst', detection: 'Detection Engineer', engineer: 'Emulation Engineer', judge: 'The Judge' };

export function buildOffice(): OfficeHandle {
  const group = new THREE.Group();
  group.name = 'office';
  const updaters: ((dt: number, time: number) => void)[] = [];
  const W = ROOM.maxX - ROOM.minX;
  const D = ROOM.maxZ - ROOM.minZ;

  // ------------------------------------------------------------------ floor, base, walls
  const base = mesh(roundedBox(W + 0.5, 0.36, D + 0.5, 0.08), plastic('#2a3047', 0.7), { cast: false });
  base.position.y = -0.18 - 0.002;
  group.add(base);
  const floor = mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ map: woodFloor(), roughness: 0.62, metalness: 0 }), { cast: false });
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);

  const wallMat = new THREE.MeshStandardMaterial({ map: paintedWall('#e9e4da'), roughness: 0.9 });
  const accentWall = new THREE.MeshStandardMaterial({ map: paintedWall('#cfdcd6'), roughness: 0.9 });
  const back = mesh(new THREE.BoxGeometry(W + 0.25, ROOM.wallHeight, 0.2), wallMat);
  back.position.set(0.12, ROOM.wallHeight / 2, ROOM.minZ - 0.1);
  const left = mesh(new THREE.BoxGeometry(0.2, ROOM.wallHeight, D), accentWall);
  left.position.set(ROOM.minX - 0.1, ROOM.wallHeight / 2, 0);
  group.add(back, left);
  const trimMat = plastic('#f7f4ee', 0.5);
  const skirtB = mesh(new THREE.BoxGeometry(W, 0.1, 0.03), trimMat, { cast: false });
  skirtB.position.set(0, 0.05, ROOM.minZ + 0.015);
  const skirtL = mesh(new THREE.BoxGeometry(0.03, 0.1, D), trimMat, { cast: false });
  skirtL.position.set(ROOM.minX + 0.015, 0.05, 0);
  const capB = mesh(roundedBox(W + 0.25, 0.08, 0.26, 0.03), plastic('#3a4160', 0.6));
  capB.position.set(0.12, ROOM.wallHeight + 0.04, ROOM.minZ - 0.1);
  const capL = mesh(roundedBox(0.26, 0.08, D, 0.03), plastic('#3a4160', 0.6));
  capL.position.set(ROOM.minX - 0.1, ROOM.wallHeight + 0.04, 0);
  group.add(skirtB, skirtL, capB, capL);

  // windows
  const sky = windowView();
  const addWindow = (pos: THREE.Vector3, rotY: number, w = 1.15, h = 1.25) => {
    const g = new THREE.Group();
    const frame = mesh(roundedBox(w + 0.1, h + 0.1, 0.06, 0.02), plastic('#f7f4ee', 0.45));
    const view = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: sky, toneMapped: false }));
    view.position.z = 0.032;
    const pane = mesh(new THREE.PlaneGeometry(w, h), glass(), { cast: false });
    pane.position.z = 0.04;
    const bar = mesh(new THREE.BoxGeometry(0.03, h, 0.03), plastic('#f7f4ee', 0.45));
    bar.position.z = 0.045;
    const bar2 = mesh(new THREE.BoxGeometry(w, 0.03, 0.03), plastic('#f7f4ee', 0.45));
    bar2.position.z = 0.045;
    const sill = mesh(roundedBox(w + 0.2, 0.04, 0.16, 0.015), plastic('#f7f4ee', 0.45));
    sill.position.set(0, -h / 2 - 0.06, 0.07);
    g.add(frame, view, pane, bar, bar2, sill);
    g.position.copy(pos);
    g.rotation.y = rotY;
    group.add(g);
  };
  addWindow(new THREE.Vector3(-1.5, 1.45, ROOM.minZ + 0.01), 0, 0.85, 1.15);

  // brand sign
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(2.6, 0.32),
    new THREE.MeshBasicMaterial({ map: labelTexture('SENTRIX AI · THREAT LAB', { w: 1024, h: 128, fg: '#2b3352', font: '800 64px Inter, system-ui, sans-serif' }), transparent: true }),
  );
  sign.position.set(-1.5, 2.36, ROOM.minZ + 0.012);
  group.add(sign);

  // rugs
  for (const r of FIXTURES.rugs) {
    const rug = mesh(roundedBox(r.size[0], 0.02, r.size[1], 0.01), new THREE.MeshStandardMaterial({ map: rugTexture(r.kind), roughness: 1 }), { cast: false });
    rug.position.set(r.center[0], 0.01, r.center[1]);
    group.add(rug);
  }

  // ------------------------------------------------------------------ workstations
  const screens = {} as Record<Exclude<ScreenId, 'status'>, Screen>;
  const look: Record<string, THREE.Vector3> = {};
  const chairs = {} as Record<AgentId, THREE.Object3D>;
  const chairHome: Partial<Record<AgentId, { pos: THREE.Vector3; rot: number }>> = {};
  const chairState: Partial<Record<AgentId, { occupied: boolean; t: number }>> = {};

  const deskWood = vinyl('#e8d9bf', { roughness: 0.5, clearcoat: 0.4 });
  const deskLeg = metal('#9aa3b5', 0.4);
  const bezel = plastic('#1d2130', 0.35);

  const station = (agent: AgentId, center: Vec2, rotation: number, seat: Vec2, wallDisplay: { pos: THREE.Vector3; rotY: number } | null) => {
    const screen = new Screen(512, 320, ACCENT[agent], SCREEN_LABEL[agent]);
    screens[agent] = screen;
    const desk = new THREE.Group();
    desk.position.copy(v3(center));
    desk.rotation.y = rotation;
    const top = mesh(roundedBox(1.9, 0.06, 0.9, 0.025), deskWood);
    top.position.y = DESK_H - 0.03;
    desk.add(top);
    for (const [x, z] of [[-0.88, -0.38], [0.88, -0.38], [-0.88, 0.38], [0.88, 0.38]]) {
      const leg = mesh(new THREE.CylinderGeometry(0.022, 0.022, DESK_H - 0.06, 10), deskLeg);
      leg.position.set(x, (DESK_H - 0.06) / 2, z);
      desk.add(leg);
    }
    const drawers = mesh(roundedBox(0.42, DESK_H - 0.12, 0.7, 0.02), vinyl(ACCENT[agent], { roughness: 0.4 }));
    drawers.position.set(0.66, (DESK_H - 0.12) / 2 + 0.02, -0.05);
    desk.add(drawers);
    for (let i = 0; i < 3; i++) {
      const handle = mesh(roundedBox(0.14, 0.02, 0.02, 0.008), metal('#e5e7eb'));
      handle.position.set(0.66, 0.12 + i * 0.13, 0.31);
      desk.add(handle);
    }
    // monitor
    const mon = new THREE.Group();
    mon.position.set(-0.05, DESK_H, -0.2);
    const foot = mesh(slab(0.24, 0.16, 0.015, 0.04), bezel);
    foot.rotation.x = -Math.PI / 2;
    foot.position.y = 0.01;
    const neck = mesh(roundedBox(0.04, 0.2, 0.03, 0.01), bezel);
    neck.position.set(0, 0.11, -0.02);
    const frame = mesh(roundedBox(0.74, 0.45, 0.035, 0.02), bezel);
    frame.position.set(0, 0.42, 0);
    const disp = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.39), screenMat(screen.texture));
    disp.position.set(0, 0.42, 0.019);
    mon.add(foot, neck, frame, disp);
    if (agent === 'judge') mon.scale.setScalar(1.35);
    desk.add(mon);
    // keyboard, mouse
    const kb = mesh(roundedBox(0.42, 0.02, 0.14, 0.008), plastic('#f2f2f2', 0.5));
    kb.position.set(-0.05, DESK_H + 0.01, 0.16);
    const keys = new THREE.Mesh(
      new THREE.PlaneGeometry(0.39, 0.11),
      new THREE.MeshStandardMaterial({
        map: canvasTexture(256, 72, (ctx, w, h) => {
          ctx.fillStyle = '#e6e6e6';
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = '#c9c9c9';
          for (let r = 0; r < 4; r++) for (let c = 0; c < 14; c++) roundRect(ctx, 4 + c * 18, 4 + r * 17, 15, 13, 3), ctx.fill();
        }),
        roughness: 0.6,
      }),
    );
    keys.rotation.x = -Math.PI / 2;
    keys.position.set(-0.05, DESK_H + 0.0215, 0.16);
    const mouse = mesh(pebble(0.03, 0.05, { power: 2.2 }), plastic('#f2f2f2', 0.4));
    mouse.scale.set(1, 0.45, 1.3);
    mouse.position.set(0.28, DESK_H + 0.012, 0.16);
    desk.add(kb, keys, mouse);
    // personal touches
    addDeskProps(agent, desk);
    group.add(desk);
    desk.updateMatrixWorld(true);
    look[agent] = disp.getWorldPosition(new THREE.Vector3());

    // wall display mirroring the monitor
    if (wallDisplay) {
    const wd = new THREE.Group();
    const wframe = mesh(roundedBox(1.42, 0.86, 0.05, 0.03), bezel);
    const wdisp = new THREE.Mesh(new THREE.PlaneGeometry(1.34, 0.8), screenMat(screen.texture));
    wdisp.position.z = 0.027;
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.9, 0.12),
      new THREE.MeshBasicMaterial({ map: labelTexture(SCREEN_LABEL[agent].toUpperCase(), { w: 512, h: 64, bg: ACCENT[agent], fg: '#10131c', font: '800 30px Inter, system-ui, sans-serif', radius: 12 }), transparent: true }),
    );
    plate.position.set(0, -0.52, 0.01);
    wd.add(wframe, wdisp, plate);
    wd.position.copy(wallDisplay.pos);
    wd.rotation.y = wallDisplay.rotY;
    group.add(wd);
    }

    // chair
    const chair = buildChair(ACCENT[agent]);
    const heading = Math.atan2(center[0] - seat[0], center[1] - seat[1]);
    chair.position.copy(v3(seat));
    chair.rotation.y = heading;
    group.add(chair);
    chairs[agent] = chair;
    chairHome[agent] = { pos: chair.position.clone(), rot: heading };
    chairState[agent] = { occupied: false, t: 0 };
  };

  const seatOf = (a: AgentId): Vec2 => {
    const s = SPOTS[HOME[a].seat];
    return [s.at[0] - Math.sin(s.heading) * 0.06, s.at[1] - Math.cos(s.heading) * 0.06];
  };
  station('analyst', FIXTURES.analystDesk.center, FIXTURES.analystDesk.rotation, seatOf('analyst'), { pos: new THREE.Vector3(ROOM.minX + 0.03, 1.66, FIXTURES.analystDesk.center[1]), rotY: Math.PI / 2 });
  station('detection', FIXTURES.detectionDesk.center, 0, seatOf('detection'), { pos: new THREE.Vector3(FIXTURES.detectionDesk.center[0], 1.66, ROOM.minZ + 0.03), rotY: 0 });
  station('engineer', FIXTURES.engineerDesk.center, 0, seatOf('engineer'), { pos: new THREE.Vector3(FIXTURES.engineerDesk.center[0], 1.66, ROOM.minZ + 0.03), rotY: 0 });
  station('judge', FIXTURES.judgeDesk.center, 0, seatOf('judge'), null);

  // ------------------------------------------------------------------ threat board
  const board = new THREE.Group();
  board.position.set(FIXTURES.whiteboard.center[0] + 0.04, 1.4, FIXTURES.whiteboard.center[1]);
  board.rotation.y = Math.PI / 2;
  const bframe = mesh(roundedBox(2.5, 1.3, 0.05, 0.025), metal('#b9c0cc', 0.4));
  const surface = new THREE.Mesh(
    new THREE.PlaneGeometry(2.38, 1.18),
    new THREE.MeshStandardMaterial({
      roughness: 0.25,
      map: canvasTexture(1024, 470, (ctx, w, h) => {
        ctx.fillStyle = '#fbfcfd';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#2b3352';
        ctx.font = '800 44px "Comic Sans MS", "Segoe Print", cursive';
        ctx.fillText('THREAT BOARD', 30, 60);
        ctx.strokeStyle = '#e5484d';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(30, 76);
        ctx.quadraticCurveTo(200, 86, 380, 74);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(62,99,221,0.45)';
        ctx.lineWidth = 3;
        for (let i = 0; i < 4; i++) {
          ctx.beginPath();
          ctx.moveTo(700, 120 + i * 70);
          ctx.bezierCurveTo(760, 100 + i * 70, 860, 160 + i * 70, 980, 120 + i * 70);
          ctx.stroke();
        }
      }),
    }),
  );
  surface.position.z = 0.026;
  const tray = mesh(roundedBox(1.2, 0.04, 0.08, 0.015), metal('#b9c0cc', 0.4));
  tray.position.set(0, -0.67, 0.05);
  board.add(bframe, surface, tray);
  for (const [i, c] of ['#e5484d', '#3e63dd', '#30a46c'].entries()) {
    const marker = mesh(limb(0.012, 0.012, 0.12), vinyl(c));
    marker.rotation.z = Math.PI / 2;
    marker.position.set(-0.3 + i * 0.1, -0.64, 0.06);
    board.add(marker);
  }
  group.add(board);
  look.whiteboard = new THREE.Vector3(ROOM.minX + 0.1, 1.45, FIXTURES.whiteboard.center[1]);
  const stickies: THREE.Object3D[] = [];
  const stickyKeys = new Set<string>();

  // ------------------------------------------------------------------ status wall, credenza, approval tray
  const status = new StatusBoard();
  const sw = new THREE.Group();
  const swFrame = mesh(roundedBox(2.5, 1.3, 0.06, 0.03), bezel);
  const swDisp = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.2), screenMat(status.texture));
  swDisp.position.z = 0.032;
  sw.add(swFrame, swDisp);
  sw.position.set(FIXTURES.statusWall.center[0], 1.62, ROOM.minZ + 0.04);
  group.add(sw);
  look.statusWall = new THREE.Vector3(FIXTURES.statusWall.center[0], 1.62, ROOM.minZ + 0.1);

  const cred = mesh(roundedBox(2.0, 0.62, 0.62, 0.03), vinyl('#46507a', { roughness: 0.45 }));
  cred.position.set(FIXTURES.credenza.center[0], 0.31, FIXTURES.credenza.center[1]);
  group.add(cred);
  const trayGroup = new THREE.Group();
  trayGroup.position.set(FIXTURES.credenza.center[0], 0.62, FIXTURES.credenza.center[1] + 0.02);
  const trayBody = mesh(lathe([[0, 0], [0.24, 0], [0.26, 0.02], [0.26, 0.08], [0.24, 0.08], [0.23, 0.02], [0, 0.02]], 4), vinyl('#2b2f45', { roughness: 0.4 }));
  trayBody.rotation.y = Math.PI / 4;
  trayBody.scale.set(1.3, 1, 0.9);
  const glowMat = new THREE.MeshBasicMaterial({ color: '#3a3f5c', toneMapped: false });
  const glow = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.012, 8, 4), glowMat);
  glow.rotation.set(Math.PI / 2, 0, Math.PI / 4);
  glow.scale.set(1.3, 0.9, 1);
  glow.position.y = 0.085;
  const trayLight = new THREE.PointLight('#febc2e', 0, 2.2, 2);
  trayLight.position.set(0, 0.35, 0.1);
  const trayLabel = new THREE.Mesh(
    new THREE.PlaneGeometry(0.62, 0.11),
    new THREE.MeshBasicMaterial({ map: labelTexture('YOUR APPROVAL', { w: 512, h: 96, bg: '#febc2e', fg: '#1b1b1b', font: '800 46px Inter, system-ui, sans-serif', radius: 14 }), transparent: true }),
  );
  trayLabel.position.set(0, -0.12, 0.315);
  trayGroup.add(trayBody, glow, trayLight, trayLabel);
  group.add(trayGroup);
  look.tray = trayGroup.position.clone().add(new THREE.Vector3(0, 0.05, 0));
  let trayState: 'empty' | 'waiting' | 'approved' | 'rejected' | 'review' = 'empty';
  const trayItem = new THREE.Group();
  trayItem.position.set(0, 0.04, 0);
  trayGroup.add(trayItem);

  // ------------------------------------------------------------------ sandbox racks
  const ledMat: THREE.MeshBasicMaterial[] = [];
  const rackScreen = new Screen(400, 260, '#7cf3ff', 'Sandbox');
  screens.rack = rackScreen;
  FIXTURES.racks.forEach((p, ri) => {
    const r = new THREE.Group();
    r.position.copy(v3(p));
    const body = mesh(roundedBox(0.95, 2.0, 0.8, 0.04), plastic('#1c2130', 0.45));
    body.position.y = 1.0;
    r.add(body);
    for (let u = 0; u < 9; u++) {
      const unit = mesh(roundedBox(0.84, 0.16, 0.02, 0.01), plastic(u % 3 === 0 ? '#2b3247' : '#252b3d', 0.4), { cast: false });
      unit.position.set(0, 0.25 + u * 0.19, 0.405);
      r.add(unit);
      for (let l = 0; l < 6; l++) {
        const m = new THREE.MeshBasicMaterial({ color: '#2f6f4f', toneMapped: false });
        ledMat.push(m);
        const led = new THREE.Mesh(new THREE.CircleGeometry(0.011, 8), m);
        led.position.set(-0.36 + l * 0.04, 0.25 + u * 0.19, 0.417);
        r.add(led);
      }
      const vent = mesh(roundedBox(0.36, 0.06, 0.01, 0.005), plastic('#11141d', 0.6), { cast: false });
      vent.position.set(0.18, 0.25 + u * 0.19, 0.418);
      r.add(vent);
    }
    if (ri === 0) {
      const disp = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.4), screenMat(rackScreen.texture));
      disp.position.set(0, 1.55, 0.43);
      const fr = mesh(roundedBox(0.68, 0.46, 0.02, 0.01), bezel);
      fr.position.set(0, 1.55, 0.415);
      r.add(fr, disp);
    }
    const lab = new THREE.Mesh(
      new THREE.PlaneGeometry(0.7, 0.1),
      new THREE.MeshBasicMaterial({ map: labelTexture(ri === 0 ? 'SANDBOX · ISOLATED' : 'NO NETWORK', { w: 512, h: 72, bg: '#7cf3ff', fg: '#0b1020', font: '800 32px Inter, system-ui, sans-serif', radius: 10 }), transparent: true }),
    );
    lab.position.set(0, 2.06, 0.405);
    r.add(lab);
    group.add(r);
  });
  look.rack = new THREE.Vector3(4.95, 1.3, -3.7);
  let rackState: RackState = 'idle';
  let rackT = 0;
  const ledPalette: Record<RackState, string[]> = {
    idle: ['#2f6f4f', '#1f3d30'],
    running: ['#7cf3ff', '#febc2e', '#4cc38a'],
    pass: ['#4cc38a', '#2f6f4f'],
    fail: ['#ff6b6e', '#7a2f30'],
    alert: ['#ff2d2d', '#ff6b6e', '#3a0d0d'],
  };
  // a red beacon on top of the racks: blinks when a live threat is detected
  const beaconMat = new THREE.MeshBasicMaterial({ color: '#4a1414', toneMapped: false });
  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.12, 16), beaconMat);
  beacon.position.set(4.95, 2.12, -4.1);
  const beaconLight = new THREE.PointLight('#ff2d2d', 0, 4.5, 2);
  beaconLight.position.set(4.95, 2.0, -3.5);
  group.add(beacon, beaconLight);

  // ------------------------------------------------------------------ meeting table, intake, coffee, bookshelf, plants
  const mt = buildMeetingTable(updaters);
  mt.position.copy(v3(FIXTURES.meetingTable.center));
  group.add(mt);

  const intake = new THREE.Group();
  intake.position.copy(v3(FIXTURES.intake.center));
  intake.add(mesh(lathe([[0, 0.62], [0.42, 0.62], [0.44, 0.64], [0.42, 0.67], [0, 0.67]], 40), vinyl('#46507a', { roughness: 0.45 })));
  intake.add(mesh(lathe([[0, 0], [0.24, 0], [0.25, 0.03], [0.05, 0.05], [0.04, 0.62], [0, 0.62]], 24), metal('#9aa3b5', 0.35)));
  const intakeSign = new THREE.Mesh(
    new THREE.PlaneGeometry(0.62, 0.2),
    new THREE.MeshBasicMaterial({ map: labelTexture('KNOWLEDGE INTAKE', { w: 512, h: 160, bg: '#ff6b6e', fg: '#fff', font: '800 50px Inter, system-ui, sans-serif', radius: 24, sub: 'training documents arrive here' }), transparent: true, side: THREE.DoubleSide }),
  );
  intakeSign.position.set(0, 1.0, -0.15);
  intakeSign.rotation.y = -0.9;
  const signPost = mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.32, 8), metal('#9aa3b5'));
  signPost.position.set(0, 0.8, -0.15);
  intake.add(intakeSign, signPost);
  const intakeItem = new THREE.Group();
  intakeItem.position.set(0, 0.69, 0.05);
  intake.add(intakeItem);
  group.add(intake);
  look.intake = intake.position.clone().add(new THREE.Vector3(0, 0.7, 0));

  // email outbox: a post box on a stand; alert emails are posted here and fly off (or bounce back)
  const outbox = new THREE.Group();
  outbox.position.copy(v3(FIXTURES.outbox.center));
  outbox.rotation.y = -Math.PI / 2; // slot faces the room (-x)
  outbox.scale.setScalar(0.72); // slot at hand height for the agents
  const stand = mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.78, 16), metal('#3a4160', 0.4));
  stand.position.y = 0.39;
  const boxBody = mesh(roundedBox(0.5, 0.42, 0.36, 0.06), vinyl('#4353ff', { roughness: 0.35 }));
  boxBody.position.y = 0.99;
  const boxLid = mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.5, 24, 1, false, 0, Math.PI), vinyl('#3442d9', { roughness: 0.35 }));
  boxLid.rotation.z = Math.PI / 2;
  boxLid.position.y = 1.2;
  const slot = mesh(new THREE.BoxGeometry(0.28, 0.025, 0.02), plastic('#0b1020', 0.6), { cast: false });
  slot.position.set(0, 1.08, 0.181);
  const outLedMat = new THREE.MeshStandardMaterial({ color: '#2b3352', emissive: '#000000', emissiveIntensity: 1.6 });
  const outLed = mesh(new THREE.SphereGeometry(0.025, 16, 12), outLedMat, { cast: false });
  outLed.position.set(0.18, 0.86, 0.182);
  const flag = new THREE.Group();
  const flagPole = mesh(new THREE.BoxGeometry(0.015, 0.26, 0.015), metal('#cfd5e2'));
  flagPole.position.y = 0.13;
  const flagPlate = mesh(new THREE.BoxGeometry(0.12, 0.08, 0.01), vinyl('#ff4d4f'));
  flagPlate.position.set(0.06, 0.22, 0);
  flag.add(flagPole, flagPlate);
  flag.position.set(0.27, 1.0, 0);
  flag.rotation.z = Math.PI / 2; // down until a message is posted
  const outSign = new THREE.Mesh(
    new THREE.PlaneGeometry(0.56, 0.18),
    new THREE.MeshBasicMaterial({ map: labelTexture('EMAIL OUTBOX', { w: 512, h: 160, bg: '#4353ff', fg: '#fff', font: '800 54px Inter, system-ui, sans-serif', radius: 24, sub: 'alert reports leave here' }), transparent: true, side: THREE.DoubleSide }),
  );
  outSign.position.set(0, 1.52, 0);
  const outPost = mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.16, 8), metal('#9aa3b5'));
  outPost.position.set(0, 1.39, 0);
  outbox.add(stand, boxBody, boxLid, slot, outLed, flag, outSign, outPost);
  group.add(outbox);
  look.outbox = outbox.position.clone().add(new THREE.Vector3(-0.15, 0.78, 0));
  outbox.updateMatrixWorld(true);
  const slotWorld = outbox.localToWorld(new THREE.Vector3(0, 1.08, 0.24)); // office-group space (the group is at the origin while building)

  /** Envelopes in flight: sent ones arc up and away with a glowing trail, failed ones bounce back. */
  type Flight = { obj: THREE.Object3D; trail: THREE.Mesh; t: number; ok: boolean; color: THREE.Color };
  const flights: Flight[] = [];
  let ledT = -1;
  let ledColor = new THREE.Color('#000000');
  let flagT = -1;
  const mailFlight = (severity: string, ok: boolean) => {
    const hex = ({ CRITICAL: '#ff4d4f', HIGH: '#ff8a3d', MEDIUM: '#ffb224', LOW: '#3e9bff' } as Record<string, string>)[severity] ?? '#ff8a3d';
    const env = buildProp('envelope');
    env.position.copy(slotWorld);
    env.rotation.set(0, -Math.PI / 2, 0);
    const trail = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 12), new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: 0.0, depthWrite: false }));
    env.add(trail);
    group.add(env);
    flights.push({ obj: env, trail, t: 0, ok, color: new THREE.Color(hex) });
    ledT = 0;
    ledColor = new THREE.Color(ok ? hex : '#ff2d2d');
    flagT = 0;
  };
  updaters.push((dt, time) => {
    for (let i = flights.length - 1; i >= 0; i--) {
      const f = flights[i];
      f.t += dt;
      const t = f.t;
      const p = f.obj.position;
      if (f.ok) {
        // pop out of the slot, hover, then whoosh up and out over the room
        if (t < 0.5) p.set(slotWorld.x - t * 0.4, slotWorld.y + t * 0.5, slotWorld.z);
        else {
          const k = t - 0.5;
          p.set(slotWorld.x - 0.2 + k * 1.6, slotWorld.y + 0.25 + k * k * 2.4 + k * 0.6, slotWorld.z - k * 1.2);
          f.obj.rotation.z = Math.sin(time * 14) * 0.25;
          f.obj.rotation.y = -Math.PI / 2 + k * 2.2;
        }
        (f.trail.material as THREE.MeshBasicMaterial).opacity = t > 0.5 ? Math.max(0, 0.55 - (t - 0.5) * 0.25) : 0;
        f.trail.scale.setScalar(1 + Math.max(0, t - 0.5) * 1.5);
        f.obj.scale.setScalar(Math.max(0.05, 1 - Math.max(0, t - 1.4) * 0.6));
        if (t > 3) {
          group.remove(f.obj);
          flights.splice(i, 1);
        }
      } else {
        // pops out, stalls with a red pulse, drops back onto the box lid
        if (t < 0.6) p.set(slotWorld.x - t * 0.5, slotWorld.y + Math.sin(t * Math.PI / 0.6 * 0.5) * 0.35, slotWorld.z);
        else if (t < 1.2) p.y = slotWorld.y + 0.35 - (t - 0.6) * 0.1 + Math.sin(t * 30) * 0.01;
        else p.set(slotWorld.x - 0.3 + Math.min(1, t - 1.2) * 0.25, Math.max(slotWorld.y + 0.22, slotWorld.y + 0.29 - (t - 1.2) * 1.2), slotWorld.z);
        f.obj.rotation.z = t < 1.2 ? Math.sin(time * 20) * 0.2 : 0.1;
        const tm = f.trail.material as THREE.MeshBasicMaterial;
        tm.color.set('#ff2d2d');
        tm.opacity = t < 2.2 ? 0.25 + Math.sin(time * 10) * 0.2 : 0;
        if (t > 6) {
          group.remove(f.obj);
          flights.splice(i, 1);
        }
      }
    }
    // LED: blinks in the severity colour while posting, then settles (green when sent, red when refused)
    if (ledT >= 0) {
      ledT += dt;
      const on = ledT < 1.6 ? Math.floor(ledT * 8) % 2 === 0 : ledT < 6;
      outLedMat.emissive.copy(on ? ledColor : new THREE.Color('#000000'));
      if (ledT > 6) ledT = -1;
    }
    // flag: up while a message is going out
    if (flagT >= 0) {
      flagT += dt;
      const up = flagT < 2.6 ? Math.min(1, flagT * 4) : Math.max(0, 1 - (flagT - 2.6) * 2);
      flag.rotation.z = (1 - up) * (Math.PI / 2);
      if (flagT > 3.2) flagT = -1;
    }
  });

  // coffee corner
  const coffee = new THREE.Group();
  coffee.position.copy(v3(FIXTURES.coffee.center));
  const counter = mesh(roundedBox(1.1, 0.8, 1.1, 0.03), vinyl('#f2ede4', { roughness: 0.4 }));
  counter.position.y = 0.4;
  const machine = mesh(roundedBox(0.36, 0.44, 0.34, 0.05), vinyl('#c4473a', { roughness: 0.3 }));
  machine.position.set(-0.1, 1.02, -0.1);
  const spout = mesh(roundedBox(0.12, 0.05, 0.12, 0.02), metal('#d0d4db'));
  spout.position.set(-0.1, 0.92, 0.1);
  coffee.add(counter, machine, spout);
  for (let i = 0; i < 3; i++) {
    const mug = buildProp('mug');
    mug.position.set(0.25 + i * 0.1, 0.84, 0.25 - i * 0.12);
    coffee.add(mug);
  }
  group.add(coffee);
  look.coffee = coffee.position.clone().add(new THREE.Vector3(0, 0.95, 0));

  // bookshelf
  const shelf = new THREE.Group();
  shelf.position.copy(v3(FIXTURES.bookshelf.center));
  shelf.rotation.y = Math.PI / 2;
  const carcass = mesh(roundedBox(1.5, 1.9, 0.5, 0.03), vinyl('#d9c3a0', { roughness: 0.5 }));
  carcass.position.y = 0.95;
  shelf.add(carcass);
  const rowMats: THREE.MeshStandardMaterial[] = [];
  const PER_ROW = 8;
  for (let s = 0; s < 4; s++) {
    const mat = new THREE.MeshStandardMaterial({ map: bookSpines(), roughness: 0.7 });
    rowMats.push(mat);
    const books = new THREE.Mesh(new THREE.PlaneGeometry(1.36, 0.36), mat);
    books.position.set(0, 0.28 + (3 - s) * 0.44, 0.252);
    const plank = mesh(new THREE.BoxGeometry(1.4, 0.03, 0.44), vinyl('#c8b08a', { roughness: 0.5 }), { cast: false });
    plank.position.set(0, 0.08 + s * 0.44, 0.03);
    shelf.add(books, plank);
  }
  const libSignMat = new THREE.MeshBasicMaterial({ transparent: true, map: labelTexture('KNOWLEDGE LIBRARY', { w: 768, h: 112, bg: '#2b3352', fg: '#fff', font: '800 44px Inter, system-ui, sans-serif', radius: 16 }) });
  const libSign = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.19), libSignMat);
  libSign.position.set(0, 2.06, 0.2);
  shelf.add(libSign);
  let libraryKey = '';
  group.add(shelf);
  look.bookshelf = shelf.position.clone().add(new THREE.Vector3(0.3, 1.1, 0));

  for (const p of FIXTURES.plants) group.add(buildPlant(p));

  // wall clock showing the real time
  const clock = new THREE.Group();
  clock.position.set(ROOM.minX + 0.03, 2.12, -0.4);
  clock.rotation.y = Math.PI / 2;
  const clockBody = mesh(lathe([[0, 0], [0.2, 0], [0.22, 0.02], [0.2, 0.05], [0, 0.05]], 40), vinyl('#2b3352'));
  clockBody.rotation.x = Math.PI / 2;
  const dial = new THREE.Mesh(new THREE.CircleGeometry(0.185, 40), plastic('#fbfaf5', 0.5));
  dial.position.z = 0.052;
  const hourHand = mesh(new THREE.BoxGeometry(0.014, 0.1, 0.006), plastic('#1b1b1b'), { cast: false });
  const minHand = mesh(new THREE.BoxGeometry(0.01, 0.15, 0.006), plastic('#1b1b1b'), { cast: false });
  hourHand.geometry.translate(0, 0.045, 0);
  minHand.geometry.translate(0, 0.07, 0);
  hourHand.position.z = 0.058;
  minHand.position.z = 0.062;
  clock.add(clockBody, dial, hourHand, minHand);
  group.add(clock);
  updaters.push(() => {
    const now = new Date();
    const m = now.getMinutes() + now.getSeconds() / 60;
    const h = (now.getHours() % 12) + m / 60;
    minHand.rotation.z = -(m / 60) * Math.PI * 2;
    hourHand.rotation.z = -(h / 12) * Math.PI * 2;
  });

  // ------------------------------------------------------------------ red-team (simulated attacker) desk
  const redScreen = new Screen(512, 320, '#ff4d4f', 'Red team');
  screens.hacker = redScreen;
  const rt = new THREE.Group();
  rt.position.copy(v3(RED_TEAM.desk));
  const rtTop = mesh(roundedBox(1.3, 0.05, 0.7, 0.02), plastic('#23262f', 0.5));
  rtTop.position.y = DESK_H - 0.025;
  rt.add(rtTop);
  for (const [x, z] of [[-0.6, -0.28], [0.6, -0.28], [-0.6, 0.28], [0.6, 0.28]]) {
    const leg = mesh(new THREE.CylinderGeometry(0.02, 0.02, DESK_H - 0.05, 8), metal('#4a4f5c', 0.4));
    leg.position.set(x, (DESK_H - 0.05) / 2, z);
    rt.add(leg);
  }
  // the laptop faces the attacker (towards -z); its lid carries a red emblem visible from the office
  const rlap = new THREE.Group();
  rlap.position.set(0, DESK_H, -0.02);
  rlap.rotation.y = Math.PI;
  const rbase = mesh(roundedBox(0.46, 0.02, 0.32, 0.008), metal('#2c2f38', 0.3));
  rbase.position.y = 0.01;
  const lid = new THREE.Group();
  lid.position.set(0, 0.02, -0.15);
  lid.rotation.x = -0.28;
  const lidShell = mesh(roundedBox(0.46, 0.3, 0.014, 0.008), metal('#2c2f38', 0.3));
  lidShell.position.y = 0.15;
  const lscreen = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.26), screenMat(redScreen.texture));
  lscreen.position.set(0, 0.15, 0.008);
  const emblem = new THREE.Mesh(
    new THREE.PlaneGeometry(0.3, 0.07),
    new THREE.MeshBasicMaterial({ map: labelTexture('RED TEAM', { w: 256, h: 64, bg: '#ff4d4f', fg: '#10131c', font: '900 34px Inter, system-ui, sans-serif', radius: 10 }), transparent: true, toneMapped: false }),
  );
  emblem.position.set(0, 0.15, -0.008);
  emblem.rotation.y = Math.PI;
  lid.add(lidShell, lscreen, emblem);
  rlap.add(rbase, lid);
  rt.add(rlap);
  // a big mirror of the attacker's console, standing behind the desk and facing the office
  const rmon = new THREE.Group();
  rmon.position.set(-0.95, 0, 0.25);
  rmon.rotation.y = Math.PI + 0.3;
  const rpole = mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.3, 10), metal('#4a4f5c', 0.4));
  rpole.position.y = 0.65;
  const rfoot = mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.03, 20), metal('#4a4f5c', 0.4));
  rfoot.position.y = 0.015;
  const rframe = mesh(roundedBox(0.98, 0.62, 0.04, 0.02), bezel);
  rframe.position.y = 1.45;
  const rdisp = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.56), screenMat(redScreen.texture));
  rdisp.position.set(0, 1.45, -0.021);
  rdisp.rotation.y = Math.PI;
  rmon.add(rpole, rfoot, rframe, rdisp);
  rt.add(rmon);
  const rtLabel = new THREE.Mesh(
    new THREE.PlaneGeometry(0.9, 0.12),
    new THREE.MeshBasicMaterial({ map: labelTexture('RED TEAM · SIMULATED ATTACKER', { w: 768, h: 96, bg: '#ff4d4f', fg: '#10131c', font: '800 36px Inter, system-ui, sans-serif', radius: 14 }), transparent: true, side: THREE.DoubleSide }),
  );
  rtLabel.position.set(0, 1.86, -0.03);
  rtLabel.rotation.y = Math.PI;
  rmon.add(rtLabel);
  const rtLamp = new THREE.PointLight('#ff3b3b', 0, 3, 2);
  rtLamp.position.set(0, 1.0, -0.2);
  rt.add(rtLamp);
  group.add(rt);
  rt.updateMatrixWorld(true);
  look.hacker = lscreen.getWorldPosition(new THREE.Vector3());
  look.redTeam = rdisp.getWorldPosition(new THREE.Vector3());
  const rtChair = buildChair('#ff4d4f');
  rtChair.position.copy(v3(RED_TEAM.seat));
  rtChair.rotation.y = 0;
  group.add(rtChair);
  let redActive = false;

  // ------------------------------------------------------------------ spawn spots and stamp marks
  const engineerDeskItem = new THREE.Group();
  engineerDeskItem.position.set(FIXTURES.engineerDesk.center[0] + 0.45, DESK_H + 0.02, FIXTURES.engineerDesk.center[1] + 0.25);
  group.add(engineerDeskItem);
  const spots: Record<SpawnSpot, THREE.Group> = { intake: intakeItem, tray: trayItem, engineerDesk: engineerDeskItem };
  const stamps: THREE.Object3D[] = [];

  const shadowTex = blobShadow();
  for (const p of [FIXTURES.meetingTable.center, FIXTURES.intake.center]) {
    const s = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.8), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
    s.rotation.x = -Math.PI / 2;
    s.position.copy(v3(p, 0.022));
    group.add(s);
  }

  const handle: OfficeHandle = {
    group,
    screens,
    status,
    look,
    chairs,
    addSticky(key, name, tone, tag, instant) {
      if (stickyKeys.has(key) || stickies.length >= 12) return;
      stickyKeys.add(key);
      const i = stickies.length;
      const note = new THREE.Mesh(
        new THREE.PlaneGeometry(0.31, 0.31),
        new THREE.MeshStandardMaterial({ map: stickyTexture(name, STICKY_COLORS[tone], tag), roughness: 0.8 }),
      );
      note.castShadow = true;
      const col = i % 6;
      const row = Math.floor(i / 6);
      note.position.set(-1.0 + col * 0.36, 0.13 - row * 0.37, 0.03 + i * 0.0005);
      note.rotation.z = (((i * 37) % 10) - 5) * 0.012;
      note.scale.setScalar(instant ? 1 : 0.01);
      board.add(note);
      stickies.push(note);
      if (instant) return;
      let t = 0;
      const grow = (dt: number) => {
        t += dt;
        const k = Math.min(1, t / 0.35);
        const s = k < 1 ? 1 + Math.sin(k * Math.PI) * 0.25 : 1;
        note.scale.setScalar(Math.max(0.01, k * s));
        if (k >= 1) updaters.splice(updaters.indexOf(grow), 1);
      };
      updaters.push(grow);
    },
    clearStickies() {
      for (const s of stickies) {
        s.removeFromParent();
        const m = (s as THREE.Mesh).material as THREE.MeshStandardMaterial;
        m.map?.dispose();
        m.dispose();
        (s as THREE.Mesh).geometry.dispose();
      }
      stickies.length = 0;
      stickyKeys.clear();
    },
    setTray(state) {
      trayState = state;
      const col = state === 'waiting' || state === 'review' ? '#febc2e' : state === 'approved' ? '#4cc38a' : state === 'rejected' ? '#ff6b6e' : '#3a3f5c';
      glowMat.color.set(col);
      trayLight.color.set(col);
      trayLight.intensity = state === 'empty' ? 0 : 1.6;
      trayItem.clear();
      if (state !== 'empty') {
        const folder = buildProp('folder');
        folder.rotation.set(-Math.PI / 2, 0, 0.2);
        folder.position.y = 0.02;
        trayItem.add(folder);
      }
    },
    setRack(state) {
      rackState = state;
      rackT = 0;
    },
    setLibrary(docs) {
      const key = docs.map((d) => `${d.title}|${d.status}`).join('/');
      if (key === libraryKey) return;
      libraryKey = key;
      const cap = PER_ROW * 4;
      const shown = docs.slice(0, docs.length > cap ? cap - 1 : cap);
      const extra = docs.length - shown.length;
      if (extra > 0) shown.push({ title: `+${extra} more`, status: 'DRAFT' });
      rowMats.forEach((m, r) => {
        const row = shown.slice(r * PER_ROW, (r + 1) * PER_ROW);
        m.map?.dispose();
        m.map = row.length || r > 0 ? librarySpines(row, r === 0 && docs.length === 0) : librarySpines([], true);
        m.needsUpdate = true;
      });
      const trained = docs.filter((d) => d.status === 'INDEXED').length;
      libSignMat.map?.dispose();
      libSignMat.map = labelTexture('KNOWLEDGE LIBRARY', { w: 768, h: 112, bg: '#2b3352', fg: '#fff', font: '800 40px Inter, system-ui, sans-serif', radius: 16, sub: `${docs.length} documents · ${trained} trained` });
      libSignMat.needsUpdate = true;
    },
    setRedTeam(active) {
      redActive = active;
      if (!active) rtLamp.intensity = 0;
    },
    mail(severity, outcome) {
      mailFlight(severity, outcome === 'sent');
    },
    spawn(prop, spot) {
      const g = spots[spot];
      g.clear();
      const obj = buildProp(prop);
      obj.rotation.set(-Math.PI / 2 + 0.05, 0, 0.3);
      if (prop === 'document') obj.rotation.set(0, 0.3, 0);
      g.add(obj);
    },
    clearSpawn(spot) {
      spots[spot].clear();
      if (spot === 'tray' && trayState !== 'empty') handle.setTray(trayState);
    },
    stampMark(passed) {
      const sheet = new THREE.Mesh(
        new THREE.PlaneGeometry(0.22, 0.29),
        new THREE.MeshStandardMaterial({
          roughness: 0.9,
          map: canvasTexture(220, 290, (ctx, w, h) => {
            ctx.fillStyle = '#fbfaf5';
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = '#b8bfc9';
            for (let y = 24; y < h - 30; y += 14) ctx.fillRect(16, y, 60 + ((y * 31) % 120), 5);
            ctx.save();
            ctx.translate(w / 2, h * 0.6);
            ctx.rotate(-0.25);
            ctx.strokeStyle = passed ? '#2f9e44' : '#e03131';
            ctx.fillStyle = passed ? '#2f9e44' : '#e03131';
            ctx.lineWidth = 6;
            roundRect(ctx, -90, -28, 180, 56, 8);
            ctx.stroke();
            ctx.font = '900 30px Inter, system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(passed ? 'VERIFIED' : 'REJECTED', 0, 2);
            ctx.restore();
          }),
        }),
      );
      sheet.rotation.set(-Math.PI / 2, 0, (stamps.length % 3) * 0.15 - 0.15);
      sheet.position.set(FIXTURES.judgeDesk.center[0] - 0.55 + (stamps.length % 3) * 0.05, DESK_H + 0.003 + stamps.length * 0.0008, FIXTURES.judgeDesk.center[1] + 0.2);
      sheet.receiveShadow = true;
      group.add(sheet);
      stamps.push(sheet);
      if (stamps.length > 4) stamps.shift()?.removeFromParent();
    },
    clearStamps() {
      for (const s of stamps) s.removeFromParent();
      stamps.length = 0;
    },
    setChair(agent, occupied) {
      const st = chairState[agent];
      if (st) st.occupied = occupied;
    },
    update(dt, time) {
      for (const s of Object.values(screens)) s.update(dt, time);
      status.update(dt, time);
      for (const u of [...updaters]) u(dt, time);
      // rack LEDs
      rackT += dt;
      const pal = ledPalette[rackState];
      const speed = rackState === 'running' || rackState === 'alert' ? 14 : rackState === 'idle' ? 1.2 : 3;
      ledMat.forEach((m, i) => {
        const on = Math.sin(time * speed * (0.6 + ((i * 13) % 7) / 7) + i * 1.7) > (rackState === 'running' || rackState === 'alert' ? 0.1 : 0.6);
        m.color.set(on ? pal[i % (pal.length - 1)] : pal[pal.length - 1]);
      });
      if ((rackState === 'pass' || rackState === 'fail') && rackT > 6) rackState = 'idle';
      if (rackState === 'alert' && rackT > 9) rackState = 'idle';
      const blink = rackState === 'alert' ? (Math.sin(time * 12) > 0 ? 1 : 0) : 0;
      beaconMat.color.set(blink ? '#ff2d2d' : '#4a1414');
      beaconLight.intensity = blink * 3.2;
      if (redActive) rtLamp.intensity = 1.2 + Math.sin(time * 6) * 0.5;
      // tray pulse
      if (trayState === 'waiting' || trayState === 'review') trayLight.intensity = 1.2 + Math.sin(time * 4) * 0.6;
      // chairs roll back when their agent stands up
      for (const a of Object.keys(chairs) as AgentId[]) {
        const st = chairState[a];
        const home = chairHome[a];
        if (!st || !home) continue;
        st.t += ((st.occupied ? 0 : 1) - st.t) * (1 - Math.exp(-4 * dt));
        const ch = chairs[a];
        const back = new THREE.Vector3(Math.sin(home.rot), 0, Math.cos(home.rot)).multiplyScalar(-0.28 * st.t);
        ch.position.copy(home.pos).add(back);
        ch.rotation.y = home.rot + st.t * 0.35;
      }
    },
  };
  return handle;
}

function buildChair(accent: string): THREE.Group {
  const g = new THREE.Group();
  const seatMat = new THREE.MeshStandardMaterial({ map: fabric(accent), roughness: 0.85 });
  const seat = mesh(pebble(0.24, 0.1, { power: 3.2 }), seatMat);
  seat.scale.set(1, 1, 0.95);
  seat.position.y = 0.24;
  const backrest = mesh(slab(0.4, 0.38, 0.06, 0.12, 0.02), seatMat);
  backrest.position.set(0, 0.52, -0.22);
  backrest.rotation.x = -0.12;
  const post = mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.2, 10), metal('#9aa3b5'));
  post.position.y = 0.12;
  const spine = mesh(roundedBox(0.04, 0.3, 0.03, 0.01), metal('#9aa3b5'));
  spine.position.set(0, 0.36, -0.22);
  g.add(seat, backrest, post, spine);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const leg = mesh(roundedBox(0.03, 0.025, 0.24, 0.01), plastic('#2b2f3a', 0.4));
    leg.position.set(Math.sin(a) * 0.11, 0.035, Math.cos(a) * 0.11);
    leg.rotation.y = a;
    const wheel = mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.02, 12), plastic('#1b1b1b', 0.5));
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(Math.sin(a) * 0.22, 0.022, Math.cos(a) * 0.22);
    g.add(leg, wheel);
  }
  return g;
}

function buildPlant(p: Vec2): THREE.Group {
  const g = new THREE.Group();
  g.position.copy(v3(p));
  const pot = mesh(lathe([[0, 0], [0.16, 0], [0.2, 0.05], [0.22, 0.34], [0.2, 0.36], [0, 0.34]], 32), vinyl('#f1e3c8', { roughness: 0.4 }));
  const soil = mesh(new THREE.CircleGeometry(0.19, 24), matte('#4a3424'), { cast: false });
  soil.rotation.x = -Math.PI / 2;
  soil.position.y = 0.33;
  g.add(pot, soil);
  const leafMat = vinyl('#3f9a5a', { roughness: 0.45, clearcoat: 0.6 });
  const leafMat2 = vinyl('#56b870', { roughness: 0.45, clearcoat: 0.6 });
  const leafGeo = pebble(0.07, 0.36, { power: 2 });
  const seed = p[0] * 13.7 + p[1] * 7.3;
  for (let i = 0; i < 11; i++) {
    const leaf = mesh(leafGeo, i % 2 ? leafMat : leafMat2);
    leaf.scale.set(1, 1, 0.25);
    leaf.position.y = 0.17;
    const tilt = new THREE.Group();
    tilt.rotation.x = 0.35 + (i % 4) * 0.18;
    tilt.add(leaf);
    const spin = new THREE.Group();
    spin.rotation.y = i * 2.4 + seed;
    spin.position.y = 0.34;
    spin.add(tilt);
    g.add(spin);
  }
  return g;
}

function addDeskProps(agent: AgentId, desk: THREE.Group) {
  const y = DESK_H;
  if (agent === 'analyst') {
    for (let i = 0; i < 3; i++) {
      const b = mesh(roundedBox(0.2, 0.04, 0.27, 0.005), vinyl(['#c44536', '#3d5a80', '#e0a458'][i], { roughness: 0.6, clearcoat: 0.2 }));
      b.position.set(-0.7, y + 0.02 + i * 0.042, 0.05);
      b.rotation.y = i * 0.2 - 0.2;
      desk.add(b);
    }
  } else if (agent === 'detection') {
    const mon2 = mesh(roundedBox(0.42, 0.3, 0.03, 0.015), plastic('#1d2130', 0.35));
    mon2.position.set(0.55, y + 0.42, -0.22);
    mon2.rotation.y = -0.4;
    const scr = new THREE.Mesh(
      new THREE.PlaneGeometry(0.38, 0.26),
      new THREE.MeshBasicMaterial({
        toneMapped: false,
        map: canvasTexture(256, 176, (ctx, w, h) => {
          ctx.fillStyle = '#0b1020';
          ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = '#4cc38a';
          ctx.lineWidth = 3;
          ctx.beginPath();
          for (let x = 0; x < w; x += 8) ctx.lineTo(x, h * 0.6 - Math.sin(x * 0.08) * 20 - ((x * 7) % 23));
          ctx.stroke();
        }),
      }),
    );
    scr.position.set(0.55, y + 0.42, -0.22);
    scr.rotation.y = -0.4;
    scr.translateZ(0.017);
    const stand = mesh(roundedBox(0.04, 0.27, 0.03, 0.01), plastic('#1d2130'));
    stand.position.set(0.55, y + 0.14, -0.24);
    desk.add(mon2, scr, stand);
  } else if (agent === 'engineer') {
    const cup = buildProp('mug');
    cup.position.set(-0.68, y + 0.04, 0.1);
    desk.add(cup);
    const duck = mesh(pebble(0.05, 0.08, { power: 2 }), vinyl('#ffd43b'));
    duck.position.set(0.48, y + 0.04, 0.12);
    desk.add(duck);
  } else {
    const gavelBlock = mesh(lathe([[0, 0], [0.08, 0], [0.085, 0.015], [0.08, 0.03], [0, 0.03]], 24), vinyl('#7a3b1f', { roughness: 0.4 }));
    gavelBlock.position.set(0.55, y, 0.15);
    desk.add(gavelBlock);
    for (let i = 0; i < 2; i++) {
      const b = mesh(roundedBox(0.06, 0.26, 0.2, 0.006), vinyl(['#24324f', '#9b1c31'][i], { roughness: 0.5, clearcoat: 0.2 }));
      b.position.set(-0.78 + i * 0.07, y + 0.13, -0.25);
      desk.add(b);
    }
  }
}


// ------------------------------------------------------------------ modern conference table
/** Where people stand around the table (layout.ts meetingN/E/S/W), as local directions from its centre. */
const MEETING_SIDES: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const TABLE_R = 0.72;
const TABLE_TOP = 0.57;

/** Walnut veneer: long straight grain with a few darker streaks, planar on the round top. */
function walnutTexture(): THREE.CanvasTexture {
  return canvasTexture(512, 512, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, '#6b4a33');
    g.addColorStop(0.5, '#7a5439');
    g.addColorStop(1, '#684631');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 140; i++) {
      const x = (i * 37.3) % w;
      const wob = 3 + (i % 5);
      ctx.strokeStyle = i % 7 === 0 ? 'rgba(40,24,14,0.35)' : i % 3 === 0 ? 'rgba(150,110,78,0.18)' : 'rgba(52,32,20,0.16)';
      ctx.lineWidth = i % 7 === 0 ? 2.2 : 1;
      ctx.beginPath();
      for (let y = 0; y <= h; y += 16) ctx.lineTo(x + Math.sin(y * 0.012 + i) * wob, y);
      ctx.stroke();
    }
  });
}

/** Lined notepad page with a few handwritten-looking strokes. */
function notepadTexture(seed: number): THREE.CanvasTexture {
  return canvasTexture(128, 176, (ctx, w, h) => {
    ctx.fillStyle = '#fbfaf5';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#2f3542';
    ctx.fillRect(0, 0, w, 12); // binding
    ctx.strokeStyle = 'rgba(90,130,200,0.35)';
    ctx.lineWidth = 1;
    for (let y = 30; y < h; y += 12) {
      ctx.beginPath();
      ctx.moveTo(6, y);
      ctx.lineTo(w - 6, y);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(220,80,80,0.45)';
    ctx.beginPath();
    ctx.moveTo(20, 14);
    ctx.lineTo(20, h);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(30,40,90,0.7)';
    ctx.lineWidth = 1.4;
    const lines = 4 + (seed % 3);
    for (let l = 0; l < lines; l++) {
      const y = 28 + l * 12;
      const len = 40 + ((seed * 17 + l * 29) % 60);
      ctx.beginPath();
      for (let x = 24; x < 24 + len; x += 3) ctx.lineTo(x, y - 3 + Math.sin(x * 0.9 + l + seed) * 2);
      ctx.stroke();
    }
  });
}

function buildPen(color: string): THREE.Group {
  const pen = new THREE.Group();
  const barrel = mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.1, 12), plastic(color, 0.3), { cast: false });
  const grip = mesh(new THREE.CylinderGeometry(0.006, 0.0058, 0.025, 12), plastic('#1b1d24', 0.6), { cast: false });
  grip.position.y = -0.055;
  const tip = mesh(new THREE.ConeGeometry(0.0055, 0.014, 12), metal('#d6d9df', 0.2), { cast: false });
  tip.position.y = -0.074;
  tip.rotation.x = Math.PI;
  const cap = mesh(new THREE.CylinderGeometry(0.0062, 0.0062, 0.012, 12), metal('#d6d9df', 0.2), { cast: false });
  cap.position.y = 0.055;
  const clip = mesh(roundedBox(0.003, 0.04, 0.002, 0.001), metal('#d6d9df', 0.2), { cast: false });
  clip.position.set(0, 0.035, 0.007);
  pen.add(barrel, grip, tip, cap, clip);
  pen.rotation.z = Math.PI / 2; // lying flat
  return pen;
}

function buildMug(color: string): THREE.Group {
  const mug = new THREE.Group();
  const body = mesh(lathe([[0, 0], [0.028, 0], [0.03, 0.004], [0.031, 0.07], [0.027, 0.07], [0.026, 0.008], [0, 0.008]], 24), vinyl(color, { roughness: 0.35 }));
  const coffee = mesh(new THREE.CircleGeometry(0.026, 20), matte('#3b2416'), { cast: false });
  coffee.rotation.x = -Math.PI / 2;
  coffee.position.y = 0.058;
  const handle = mesh(new THREE.TorusGeometry(0.018, 0.005, 8, 16, Math.PI), vinyl(color, { roughness: 0.35 }));
  handle.rotation.z = -Math.PI / 2;
  handle.position.set(0.031, 0.036, 0);
  mug.add(body, coffee, handle);
  return mug;
}

/** Conference chair: slate fabric, tall mesh back, armrests, five-star base on castors. */
function buildMeetingChair(): THREE.Group {
  const g = new THREE.Group();
  const fabricMat = new THREE.MeshStandardMaterial({ map: fabric('#596173'), roughness: 0.9 });
  const frame = plastic('#23262f', 0.45);
  const chrome = metal('#c2c7d0', 0.25);
  const seat = mesh(pebble(0.22, 0.08, { power: 3.4 }), fabricMat);
  seat.scale.set(1, 1, 0.92);
  seat.position.y = 0.25;
  const back = mesh(slab(0.38, 0.4, 0.04, 0.14, 0.015), fabricMat);
  back.position.set(0, 0.55, -0.2);
  back.rotation.x = -0.1;
  const backFrame = mesh(slab(0.4, 0.42, 0.02, 0.15, 0.01), frame);
  backFrame.position.set(0, 0.55, -0.222);
  backFrame.rotation.x = -0.1;
  const spine = mesh(roundedBox(0.05, 0.26, 0.03, 0.012), frame);
  spine.position.set(0, 0.36, -0.2);
  g.add(seat, back, backFrame, spine);
  for (const side of [-1, 1]) {
    const post = mesh(roundedBox(0.025, 0.12, 0.025, 0.008), chrome);
    post.position.set(side * 0.2, 0.32, -0.02);
    const pad = mesh(roundedBox(0.045, 0.02, 0.2, 0.009), frame);
    pad.position.set(side * 0.2, 0.385, -0.03);
    g.add(post, pad);
  }
  const gas = mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.17, 12), chrome);
  gas.position.y = 0.13;
  g.add(gas);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const leg = mesh(roundedBox(0.028, 0.022, 0.22, 0.01), chrome);
    leg.position.set(Math.sin(a) * 0.1, 0.04, Math.cos(a) * 0.1);
    leg.rotation.y = a;
    const wheel = mesh(new THREE.SphereGeometry(0.02, 10, 8), plastic('#15171c', 0.5));
    wheel.position.set(Math.sin(a) * 0.2, 0.02, Math.cos(a) * 0.2);
    g.add(leg, wheel);
  }
  return g;
}

/**
 * A modern round conference table: walnut top with a pale edge band and a dark inlay ring, a charcoal
 * column on a four-arm star base, four conference chairs tucked in on the diagonals (the four sides stay
 * free: that is where the agents stand for stand-ups), and a working table: notepads and pens at each
 * place, a laptop showing the SOC dashboard, a speakerphone whose ring breathes, water and coffee.
 */
function buildMeetingTable(updaters: ((dt: number, time: number) => void)[]): THREE.Group {
  const mt = new THREE.Group();
  const walnut = new THREE.MeshPhysicalMaterial({ map: walnutTexture(), roughness: 0.38, clearcoat: 0.6, clearcoatRoughness: 0.25 });
  const edge = vinyl('#e9dfcf', { roughness: 0.4 });
  const under = matte('#2a2d35');
  const top = mesh(new THREE.CylinderGeometry(TABLE_R, TABLE_R - 0.025, 0.035, 72), [edge, walnut, under]);
  top.position.y = TABLE_TOP - 0.0175;
  const apron = mesh(new THREE.CylinderGeometry(TABLE_R - 0.12, TABLE_R - 0.12, 0.04, 48), under);
  apron.position.y = TABLE_TOP - 0.055;
  const inlay = mesh(new THREE.RingGeometry(0.2, 0.225, 64), matte('#2b2f38'), { cast: false });
  inlay.rotation.x = -Math.PI / 2;
  inlay.position.y = TABLE_TOP + 0.0008;
  mt.add(top, apron, inlay);

  // charcoal column on a four-arm star base with glides
  const charcoal = metal('#2d3039', 0.4);
  const column = mesh(new THREE.CylinderGeometry(0.055, 0.07, TABLE_TOP - 0.09, 24), charcoal);
  column.position.y = (TABLE_TOP - 0.09) / 2 + 0.03;
  mt.add(column);
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i / 4) * Math.PI * 2;
    const arm = mesh(roundedBox(0.07, 0.035, 0.42, 0.015), charcoal);
    arm.position.set(Math.sin(a) * 0.21, 0.03, Math.cos(a) * 0.21);
    arm.rotation.y = a;
    const glide = mesh(new THREE.CylinderGeometry(0.025, 0.028, 0.014, 16), plastic('#15171c', 0.6));
    glide.position.set(Math.sin(a) * 0.4, 0.007, Math.cos(a) * 0.4);
    mt.add(arm, glide);
  }

  // four conference chairs on the diagonals, tucked under the edge and facing the centre
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i / 4) * Math.PI * 2;
    const chair = buildMeetingChair();
    const r = 0.82 + (i % 2) * 0.04; // not perfectly aligned: looks used
    chair.position.set(Math.sin(a) * r, 0, Math.cos(a) * r);
    chair.rotation.y = a + Math.PI + (i % 2 ? 0.12 : -0.08);
    mt.add(chair);
  }

  // a notepad and pen at each standing place
  const penColors = ['#1f3a93', '#111318', '#b0302f', '#1f3a93'];
  MEETING_SIDES.forEach(([dx, dz], i) => {
    const facing = Math.atan2(dx, dz);
    const place = new THREE.Group();
    place.position.set(dx * 0.5, TABLE_TOP, dz * 0.5);
    place.rotation.y = facing + (i % 2 ? 0.15 : -0.1);
    const pad = mesh(roundedBox(0.13, 0.008, 0.18, 0.004), matte('#fbfaf5'), { cast: false });
    pad.position.y = 0.004;
    const page = new THREE.Mesh(new THREE.PlaneGeometry(0.128, 0.176), new THREE.MeshStandardMaterial({ map: notepadTexture(i + 1), roughness: 0.9 }));
    page.rotation.x = -Math.PI / 2;
    page.position.y = 0.0085;
    const pen = buildPen(penColors[i]);
    pen.position.set(0.095, 0.007, 0.01);
    pen.rotation.y = 0.25;
    place.add(pad, page, pen);
    mt.add(place);
  });

  // laptop, open, showing the SOC dashboard
  const laptop = new THREE.Group();
  const shell = metal('#c9ccd3', 0.3);
  const lbase = mesh(roundedBox(0.3, 0.014, 0.21, 0.006), shell);
  const keys = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.1), matte('#2b2f38'));
  keys.rotation.x = -Math.PI / 2;
  keys.position.set(0, 0.0075, -0.02);
  const hinge = new THREE.Group();
  hinge.position.set(0, 0.007, -0.105);
  hinge.rotation.x = -0.28;
  const lid = mesh(roundedBox(0.3, 0.2, 0.01, 0.006), shell);
  lid.position.y = 0.1;
  const display = new THREE.Mesh(
    new THREE.PlaneGeometry(0.27, 0.17),
    screenMat(
      canvasTexture(256, 160, (ctx, w, h) => {
        ctx.fillStyle = '#0d1020';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#6366f1';
        ctx.fillRect(10, 10, 70, 8);
        const bars = [40, 62, 34, 80, 55, 96, 70];
        bars.forEach((b, k) => {
          ctx.fillStyle = k === 5 ? '#ff6b6e' : '#4cc38a';
          ctx.fillRect(14 + k * 22, h - 16 - b, 14, b);
        });
        ctx.strokeStyle = '#a5b4fc';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let x = 10; x < w - 10; x += 6) ctx.lineTo(x, 52 - Math.sin(x * 0.05) * 14);
        ctx.stroke();
      }),
    ),
  );
  display.position.set(0, 0.1, 0.0055);
  hinge.add(lid, display);
  laptop.add(lbase, keys, hinge);
  laptop.position.set(0.3, TABLE_TOP + 0.007, -0.3);
  laptop.rotation.y = -0.75 + Math.PI;
  mt.add(laptop);

  // conference speakerphone in the middle; its ring breathes while the room is in use
  const phone = new THREE.Group();
  phone.add(mesh(lathe([[0, 0], [0.085, 0], [0.095, 0.01], [0.09, 0.026], [0, 0.03]], 40), plastic('#1f222a', 0.45)));
  const grill = mesh(new THREE.CircleGeometry(0.07, 32), matte('#3a3f4b'), { cast: false });
  grill.rotation.x = -Math.PI / 2;
  grill.position.y = 0.0305;
  const ringMat = new THREE.MeshBasicMaterial({ color: '#38bdf8', toneMapped: false, transparent: true, opacity: 0.85 });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.078, 0.0035, 8, 48), ringMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.029;
  phone.add(grill, ring);
  phone.position.y = TABLE_TOP;
  mt.add(phone);
  updaters.push((_dt, time) => {
    ringMat.opacity = 0.45 + 0.4 * (0.5 + 0.5 * Math.sin(time * 1.6));
  });

  // water carafe with two glasses, and two coffee mugs
  const carafe = mesh(lathe([[0, 0], [0.045, 0], [0.05, 0.02], [0.048, 0.12], [0.03, 0.16], [0.032, 0.19], [0, 0.19]], 32), glass());
  carafe.position.set(-0.32, TABLE_TOP, -0.22);
  mt.add(carafe);
  for (const [x, z] of [[-0.22, -0.3], [-0.38, -0.1]] as [number, number][]) {
    const cup = mesh(lathe([[0, 0], [0.026, 0], [0.03, 0.09], [0, 0.09]], 24), glass());
    cup.position.set(x, TABLE_TOP, z);
    mt.add(cup);
  }
  const mugA = buildMug('#f5f1ea');
  mugA.position.set(0.36, TABLE_TOP, 0.24);
  mugA.rotation.y = 0.8;
  const mugB = buildMug('#6366f1');
  mugB.position.set(-0.3, TABLE_TOP, 0.3);
  mugB.rotation.y = -1.2;
  mt.add(mugA, mugB);
  return mt;
}
