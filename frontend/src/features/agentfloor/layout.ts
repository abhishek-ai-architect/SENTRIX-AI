/**
 * The office floor plan: pure data shared by the planner (where agents go), the navigation grid
 * (what they walk around) and the scene builder (what is drawn where).
 *
 * Units are metres; +x is right, +z is towards the camera. Walls stand at x = -8 (left) and
 * z = -6 (back). A heading of 0 faces +z.
 */
import type { AgentId } from './agents';

export type Vec2 = [number, number];

export interface Spot {
  /** Where the agent stands (or sits). */
  at: Vec2;
  /** Heading while there, radians (0 faces +z). */
  heading: number;
}

export const ROOM = { minX: -6, maxX: 6, minZ: -4.5, maxZ: 4.5, wallHeight: 2.6 };

const FACE_LEFT_WALL = -Math.PI / 2;
const FACE_BACK_WALL = Math.PI;

export type SpotId =
  | 'analystSeat'
  | 'analystStand'
  | 'detectionSeat'
  | 'detectionStand'
  | 'engineerSeat'
  | 'engineerStand'
  | 'judgeSeat'
  | 'judgeStand'
  | 'whiteboard'
  | 'whiteboardSide'
  | 'rack'
  | 'rackSide'
  | 'tray'
  | 'statusWall'
  | 'intake'
  | 'coffee'
  | 'bookshelf'
  | 'meetingN'
  | 'meetingE'
  | 'meetingS'
  | 'meetingW'
  | 'window'
  | 'detectionDesk'
  | 'redTeamWatch'
  | 'outbox';

export const SPOTS: Record<SpotId, Spot> = {
  analystSeat: { at: [-4.62, 1.0], heading: FACE_LEFT_WALL },
  analystStand: { at: [-4.1, 1.0], heading: FACE_LEFT_WALL },
  detectionSeat: { at: [-3.0, -3.12], heading: FACE_BACK_WALL },
  detectionStand: { at: [-3.0, -2.55], heading: FACE_BACK_WALL },
  engineerSeat: { at: [0.0, -3.12], heading: FACE_BACK_WALL },
  engineerStand: { at: [0.0, -2.55], heading: FACE_BACK_WALL },
  judgeSeat: { at: [4.6, -0.42], heading: FACE_BACK_WALL },
  judgeStand: { at: [4.6, 0.12], heading: FACE_BACK_WALL },
  whiteboard: { at: [-5.15, -2.0], heading: FACE_LEFT_WALL },
  whiteboardSide: { at: [-4.55, -1.15], heading: -2.2 },
  rack: { at: [4.95, -3.08], heading: FACE_BACK_WALL },
  rackSide: { at: [3.7, -2.95], heading: 2.4 },
  tray: { at: [2.6, -3.3], heading: FACE_BACK_WALL },
  statusWall: { at: [2.6, -2.1], heading: FACE_BACK_WALL },
  intake: { at: [3.95, 2.72], heading: 0.96 },
  coffee: { at: [-4.5, -3.0], heading: -2.36 },
  bookshelf: { at: [-4.95, 3.2], heading: FACE_LEFT_WALL },
  meetingN: { at: [0.6, 0.05], heading: 0 },
  meetingE: { at: [1.78, 1.2], heading: -Math.PI / 2 },
  meetingS: { at: [0.6, 2.35], heading: Math.PI },
  meetingW: { at: [-0.58, 1.2], heading: Math.PI / 2 },
  window: { at: [-1.5, -3.2], heading: FACE_BACK_WALL },
  /** Beside the Detection Engineer's chair: where a teammate stands to look at an alert. */
  detectionDesk: { at: [-2.2, -2.75], heading: -2.6 },
  /** Facing the red-team desk across the office. */
  redTeamWatch: { at: [-2.8, 2.55], heading: 0 },
  /** In front of the email outbox on the right of the office (facing +x). */
  outbox: { at: [4.85, 1.45], heading: Math.PI / 2 },
};

/** The red-team (simulated attacker) desk at the front of the office. */
export const RED_TEAM = { desk: [-2.8, 3.72] as Vec2, seat: [-2.8, 3.12] as Vec2 };

/** Each agent's own workplace. */
export const HOME: Record<AgentId, { seat: SpotId; stand: SpotId }> = {
  analyst: { seat: 'analystSeat', stand: 'analystStand' },
  detection: { seat: 'detectionSeat', stand: 'detectionStand' },
  engineer: { seat: 'engineerSeat', stand: 'engineerStand' },
  judge: { seat: 'judgeSeat', stand: 'judgeStand' },
};

/** Furniture footprints the agents walk around: [minX, minZ, maxX, maxZ]. */
export const OBSTACLES: [number, number, number, number][] = [
  [-6, 0.05, -5.0, 1.95], // analyst desk
  [-6, 2.45, -5.45, 3.95], // bookshelf
  [-6, -4.5, -4.9, -3.4], // coffee counter
  [-3.95, -4.5, -2.05, -3.55], // detection desk
  [-0.95, -4.5, 0.95, -3.55], // engineer desk
  [1.6, -4.5, 3.6, -3.85], // credenza with the approval tray
  [3.95, -4.5, 5.95, -3.7], // sandbox racks
  [3.65, -1.65, 5.55, -0.75], // judge bench
  [-0.1, 0.5, 1.3, 1.9], // meeting table
  [4.15, 2.75, 5.05, 3.65], // intake table
  [5.3, 3.8, 5.8, 4.3], // plants
  [-5.8, 3.95, -5.3, 4.4],
  [-1.75, -4.4, -1.25, -3.9],
  [-5.8, -0.65, -5.3, -0.15],
  [2.15, 3.65, 2.65, 4.15],
  [-4.05, 2.85, -2.0, 4.3], // red-team desk, chair and console
  [5.25, 1.2, 5.75, 1.7], // email outbox
];

/** Where things sit, for the scene builder. */
export const FIXTURES = {
  analystDesk: { center: [-5.5, 1.0] as Vec2, rotation: Math.PI / 2 },
  detectionDesk: { center: [-3.0, -4.02] as Vec2, rotation: 0 },
  engineerDesk: { center: [0.0, -4.02] as Vec2, rotation: 0 },
  judgeDesk: { center: [4.6, -1.2] as Vec2, rotation: 0 },
  whiteboard: { center: [-5.96, -2.0] as Vec2, width: 2.4 },
  statusWall: { center: [2.6, -4.46] as Vec2, width: 2.4 },
  credenza: { center: [2.6, -4.18] as Vec2 },
  racks: [[4.45, -4.1], [5.45, -4.1]] as Vec2[],
  bookshelf: { center: [-5.75, 3.2] as Vec2 },
  coffee: { center: [-5.45, -3.95] as Vec2 },
  meetingTable: { center: [0.6, 1.2] as Vec2 },
  intake: { center: [4.6, 3.2] as Vec2 },
  /** The email outbox: alert emails are posted here. */
  outbox: { center: [5.5, 1.45] as Vec2 },
  plants: [[5.55, 4.05], [-5.55, 4.17], [-1.5, -4.15], [-5.55, -0.4], [2.4, 3.9]] as Vec2[],
  rugs: [
    { center: [0.6, 1.2] as Vec2, size: [3.6, 3.0] as Vec2, kind: 'meeting' as const },
    { center: [-3.0, -2.35] as Vec2, size: [2.4, 1.5] as Vec2, kind: 'stripes' as const },
  ],
};
