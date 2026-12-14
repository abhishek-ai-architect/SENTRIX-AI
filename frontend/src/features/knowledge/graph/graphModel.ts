import type { GraphEdge, GraphNode } from '@/types';
import { GroupKey, ShapeKey, nodeRadius, relationLabel, shortLabel, typeColor, typeMeta } from './graphEncoding';

/** Simulation node shared by the 2D and 3D canvases (the force engine adds x/y/z, v*, f*). */
export interface SimNode {
  id: string;
  raw: GraphNode;
  r: number;
  color: string;
  group: GroupKey;
  shape: ShapeKey;
  degree: number;
  /** 0 = most connected; drives label priority. */
  rank: number;
  label: string;
  neighbours: Set<string>;
  x?: number;
  y?: number;
  z?: number;
  vx?: number;
  vy?: number;
  vz?: number;
  fx?: number;
  fy?: number;
  fz?: number;
  [key: string]: unknown;
}

export interface SimLink {
  id: string;
  raw: GraphEdge;
  label: string;
  width: number;
  source: string | SimNode;
  target: string | SimNode;
  [key: string]: unknown;
}

export interface SimData {
  nodes: SimNode[];
  links: SimLink[];
}

export const endpointId = (end: string | SimNode) => (typeof end === 'string' ? end : end.id);

/**
 * Build simulation data from explorer results. Nodes that survive a filter change keep their
 * position (and pin) from `previous`, so the change animates instead of re-scattering the graph.
 */
export function buildSimData(
  nodes: GraphNode[],
  edges: GraphEdge[],
  previous: SimData,
  pinned: Set<string>
): SimData {
  const old = new Map(previous.nodes.map((n) => [n.id, n]));
  const ranked = [...nodes].sort((a, b) => b.degree - a.degree || a.name.localeCompare(b.name));
  const rank = new Map(ranked.map((n, i) => [n.id, i]));
  const simNodes: SimNode[] = nodes.map((n) => {
    const meta = typeMeta(n.entity_type);
    const prev = old.get(n.id);
    const isPinned = pinned.has(n.id);
    return {
      id: n.id,
      raw: n,
      r: nodeRadius(n.degree),
      color: typeColor(n.entity_type),
      group: meta.group,
      shape: meta.shape,
      degree: n.degree,
      rank: rank.get(n.id) ?? 0,
      label: shortLabel(n.name),
      neighbours: new Set<string>(),
      x: prev?.x,
      y: prev?.y,
      z: prev?.z,
      fx: isPinned ? prev?.x : undefined,
      fy: isPinned ? prev?.y : undefined,
      fz: isPinned ? prev?.z : undefined,
    };
  });
  const byId = new Map(simNodes.map((n) => [n.id, n]));
  const links: SimLink[] = edges
    .filter((e) => byId.has(e.source) && byId.has(e.target) && e.source !== e.target)
    .map((e) => {
      byId.get(e.source)!.neighbours.add(e.target);
      byId.get(e.target)!.neighbours.add(e.source);
      return {
        id: e.id,
        raw: e,
        source: e.source,
        target: e.target,
        label: relationLabel(e.keywords),
        width: Math.min(3, 0.8 + Math.log2(1 + e.weight) * 0.7),
      };
    });
  for (const id of [...pinned]) if (!byId.has(id)) pinned.delete(id);
  return { nodes: simNodes, links };
}

/** Nodes (and the link, if any) in focus: hovered node > hovered link > selected node. */
export interface Highlight {
  nodes: Set<string>;
  centre: string | null;
  link: SimLink | null;
}

export function computeHighlight(
  byId: Map<string, SimNode>,
  hoverNode: string | null,
  hoverLink: SimLink | null,
  selectedId: string | null
): Highlight | null {
  const centre = hoverNode ?? (hoverLink ? null : selectedId);
  if (centre && byId.has(centre)) {
    return { nodes: new Set([centre, ...byId.get(centre)!.neighbours]), centre, link: null };
  }
  if (hoverLink) {
    return {
      nodes: new Set([endpointId(hoverLink.source), endpointId(hoverLink.target)]),
      centre: null,
      link: hoverLink,
    };
  }
  return null;
}

export function linkIsHot(h: Highlight | null, l: SimLink): boolean {
  if (!h) return false;
  if (h.link) return h.link.id === l.id;
  return endpointId(l.source) === h.centre || endpointId(l.target) === h.centre;
}

/** How many of the top-ranked nodes get a permanent label at zoom factor k. */
export function labelBudget(count: number, k: number): number {
  const baseline = Math.max(10, Math.round(count * 0.12));
  if (k >= 3) return count;
  if (k >= 1.8) return Math.max(baseline, Math.round(count * 0.45));
  return baseline;
}

/**
 * Live "ask the graph" trace drawn over the canvas. `at` is a performance.now() timestamp so the
 * canvas can fade each item in as the agent reaches it.
 */
export interface ActivatedNode {
  /** seed: matched by the query (exact identifier or semantic); reached: via a relationship. */
  kind: 'seed' | 'reached';
  at: number;
}

export interface ActivatedLink {
  /** path: neighbour expansion of a matched entity; theme: matched the query's themes. */
  kind: 'path' | 'theme';
  at: number;
}

export interface GraphActivation {
  nodes: Map<string, ActivatedNode>;
  links: Map<string, ActivatedLink>;
  /** Entities the answer is pointing at right now (hovered name or citation). */
  spotlight: Set<string>;
  /** The retrieved subgraph: what the camera frames while a query is shown. */
  focusIds: Set<string>;
  /** Bumped when the camera should re-frame `focusIds`. */
  fitKey: number;
}

export const TRACE_GOLD = '#F5B83D';
export const TRACE_CYAN = '#38BDF8';

/** 0 -> 1 over `ms` after `at` (ease-out), for fading activated items in. */
export function revealProgress(at: number, now: number, ms = 450): number {
  const t = Math.max(0, Math.min(1, (now - at) / ms));
  return 1 - (1 - t) * (1 - t);
}

/** Shared canvas API so the page drives 2D and 3D the same way. */
export interface GraphCanvasHandle {
  zoomBy: (factor: number) => void;
  /** Animate the camera so every node is visible. */
  fit: () => void;
  /** Unpin every node and re-run the simulation from the current positions. */
  relayout: () => void;
  exportPng: () => string | undefined;
}

export interface GraphCanvasProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  layout: import('./graphPhysics').GraphLayout;
  physics: import('./graphPhysics').PhysicsSettings;
  /** Freeze every node where it is. */
  frozen: boolean;
  /** Draw relationship names on all edges once zoomed in (highlighted edges always show them). */
  showRelationLabels: boolean;
  selectedId: string | null;
  onSelectNode: (id: string | null) => void;
  onSelectEdge: (edge: GraphEdge) => void;
  /** Right-click: show this node's neighbourhood. */
  onFocusNode: (id: string) => void;
  /** Live query trace: lights up what the agent retrieved, dims the rest. */
  activation?: GraphActivation | null;
}
