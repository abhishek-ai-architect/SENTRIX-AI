import type { GroupKey } from './graphEncoding';

export type GraphLayout = 'force' | 'clustered' | 'circular';

/** User-tunable force settings (exposed as sliders in the Physics panel). */
export interface PhysicsSettings {
  /** Many-body repulsion between nodes (d3 charge strength, negated). */
  repulsion: number;
  /** Extra rest length of each relationship, added to the two node radii. */
  linkDistance: number;
  /** Pull towards the centre (force layout) - keeps disconnected islands close. */
  gravity: number;
}

export const DEFAULT_PHYSICS: PhysicsSettings = { repulsion: 140, linkDistance: 40, gravity: 0.06 };

export const PHYSICS_LIMITS = {
  repulsion: { min: 20, max: 500, step: 10 },
  linkDistance: { min: 10, max: 200, step: 5 },
  gravity: { min: 0, max: 0.3, step: 0.01 },
} as const;

/** Pull strength towards the group anchor in the clustered layout. */
export const CLUSTER_STRENGTH = 0.14;

const GROUP_ANGLE: Record<GroupKey, number> = {
  adversary: -Math.PI / 2,
  exposure: Math.PI / 6,
  defense: (5 * Math.PI) / 6,
};

/** Anchor point for a group in the clustered layout (three sectors around the centre). */
export function groupAnchor(group: GroupKey, nodeCount: number): { x: number; y: number } {
  const distance = 60 + Math.sqrt(Math.max(nodeCount, 1)) * 16;
  const angle = GROUP_ANGLE[group];
  return { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance };
}

/**
 * Fixed positions for the circular layout: nodes ordered by group then degree around one ring,
 * so each group occupies a contiguous arc.
 */
export function circularPositions<T extends { id: string; group: GroupKey; degree: number; r: number }>(
  nodes: T[],
  groupOrder: GroupKey[]
): Map<string, { x: number; y: number }> {
  const ordered = [...nodes].sort(
    (a, b) => groupOrder.indexOf(a.group) - groupOrder.indexOf(b.group) || b.degree - a.degree
  );
  const circumference = ordered.reduce((sum, n) => sum + n.r * 2 + 10, 0);
  const radius = Math.max(120, circumference / (2 * Math.PI));
  const positions = new Map<string, { x: number; y: number }>();
  let travelled = 0;
  for (const n of ordered) {
    const arc = n.r * 2 + 10;
    const angle = ((travelled + arc / 2) / circumference) * 2 * Math.PI - Math.PI / 2;
    positions.set(n.id, { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
    travelled += arc;
  }
  return positions;
}
