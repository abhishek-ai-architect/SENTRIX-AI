import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import ForceGraph2D, { ForceGraphMethods, LinkObject, NodeObject } from 'react-force-graph-2d';
import { forceCollide, forceX, forceY } from 'd3-force';
import { useUiStore } from '@/stores/uiStore';
import { GROUP_ORDER, NODE_INK, SHAPE_PATHS, ShapeKey } from './graphEncoding';
import { CLUSTER_STRENGTH, circularPositions, groupAnchor } from './graphPhysics';
import {
  GraphCanvasHandle,
  GraphCanvasProps,
  SimData,
  SimLink,
  SimNode,
  TRACE_CYAN,
  TRACE_GOLD,
  buildSimData,
  computeHighlight,
  labelBudget,
  linkIsHot as isHot,
  revealProgress,
} from './graphModel';

export type { GraphCanvasHandle } from './graphModel';

type FNode = SimNode & NodeObject;
type FLink = SimLink & LinkObject;

/** Canvas colours per theme (a canvas cannot read CSS variables). `P` is the active set. */
const PALETTES = {
  dark: {
    surface: '#0B0D12', text: '#E5E7EB', muted: '#9CA3AF', link: 'rgba(156, 163, 175, 0.38)',
    linkDim: 'rgba(156, 163, 175, 0.06)', linkHot: 'rgba(229, 231, 235, 0.9)', hot: '#FFFFFF',
    glow: (a: number) => `rgba(255,255,255,${a})`, labelBg: 'rgba(11, 13, 18, 0.72)', labelBgStrong: 'rgba(21, 25, 36, 0.92)',
  },
  light: {
    surface: '#F4F5F8', text: '#1F2430', muted: '#5B6270', link: 'rgba(71, 85, 105, 0.38)',
    linkDim: 'rgba(71, 85, 105, 0.08)', linkHot: 'rgba(15, 23, 42, 0.85)', hot: '#111827',
    glow: (a: number) => `rgba(15,23,42,${a * 0.6})`, labelBg: 'rgba(255, 255, 255, 0.85)', labelBgStrong: 'rgba(255, 255, 255, 0.96)',
  },
};
let P = PALETTES.dark;
const FONT = 'Inter, ui-sans-serif, system-ui, sans-serif';
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function rgba(hex: string, alpha: number): string {
  const v = parseInt(hex.slice(1), 16);
  return `rgba(${(v >> 16) & 255}, ${(v >> 8) & 255}, ${v & 255}, ${alpha})`;
}

const ICONS: Partial<Record<ShapeKey, Path2D>> = {};
function iconPath(shape: ShapeKey): Path2D | null {
  if (typeof Path2D === 'undefined') return null;
  if (!ICONS[shape]) {
    if (shape === 'circle') {
      const p = new Path2D();
      p.arc(12, 12, 8, 0, Math.PI * 2);
      ICONS[shape] = p;
    } else {
      ICONS[shape] = new Path2D(SHAPE_PATHS[shape]);
    }
  }
  return ICONS[shape]!;
}

interface LabelCandidate {
  node: FNode;
  forced: boolean;
  /** Shown regardless of the zoom budget (still culled on collision). */
  boost?: boolean;
  /** Pill border colour for traced entities. */
  accent?: string;
}

export const GraphCanvas = forwardRef<GraphCanvasHandle, GraphCanvasProps>(
  (
    {
      nodes,
      edges,
      layout,
      physics,
      frozen,
      showRelationLabels,
      selectedId,
      onSelectNode,
      onSelectEdge,
      onFocusNode,
      activation = null,
    },
    ref
  ) => {
    const fgRef = useRef<ForceGraphMethods<FNode, FLink> | undefined>(undefined);
    const containerRef = useRef<HTMLDivElement>(null);
    const [size, setSize] = useState({ width: 0, height: 0 });
    const [hoverNode, setHoverNode] = useState<string | null>(null);
    const [hoverLink, setHoverLink] = useState<FLink | null>(null);
    const pinned = useRef(new Set<string>());
    const lastData = useRef<SimData>({ nodes: [], links: [] });
    const needsFit = useRef(true);
    const labels = useRef<LabelCandidate[]>([]);
    const linkLabels = useRef<{ link: FLink; hot: boolean }[]>([]);
    const activationRef = useRef(activation);
    activationRef.current = activation;

    // Track the container size: the canvas needs explicit pixel dimensions.
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
      measure();
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(measure);
      observer.observe(el);
      return () => observer.disconnect();
    }, []);

    // Survivors of a filter change keep their position, so the change animates.
    const graphData = useMemo(() => {
      const data = buildSimData(nodes, edges, lastData.current, pinned.current);
      needsFit.current = true;
      lastData.current = data;
      return data as { nodes: FNode[]; links: FLink[] };
    }, [nodes, edges]);

    const nodeById = useMemo(() => new Map(graphData.nodes.map((n) => [n.id, n])), [graphData]);

    // Forces: charge + link + collision always; centring (force) or group anchors (clustered).
    useEffect(() => {
      const fg = fgRef.current;
      if (!fg) return;
      const count = graphData.nodes.length;
      fg.d3Force('charge')?.strength(-physics.repulsion).distanceMax(500);
      fg.d3Force('link')?.distance(
        (l: FLink) => physics.linkDistance + (l.source as FNode).r + (l.target as FNode).r
      );
      fg.d3Force('collide', forceCollide<FNode>((n) => n.r + 3).iterations(2) as any);
      const clustered = layout === 'clustered';
      fg.d3Force(
        'x',
        forceX<FNode>((n) => (clustered ? groupAnchor(n.group, count).x : 0)).strength(
          clustered ? CLUSTER_STRENGTH : physics.gravity
        ) as any
      );
      fg.d3Force(
        'y',
        forceY<FNode>((n) => (clustered ? groupAnchor(n.group, count).y : 0)).strength(
          clustered ? CLUSTER_STRENGTH : physics.gravity
        ) as any
      );
      fg.d3ReheatSimulation();
    }, [physics, layout, graphData, size.width]);

    // Circular layout pins every node on a ring; leaving it releases them (except user pins).
    const prevLayout = useRef(layout);
    useEffect(() => {
      if (layout === 'circular') {
        const positions = circularPositions(graphData.nodes, GROUP_ORDER);
        for (const n of graphData.nodes) {
          const p = positions.get(n.id)!;
          n.fx = p.x;
          n.fy = p.y;
        }
      } else if (prevLayout.current === 'circular') {
        for (const n of graphData.nodes) {
          if (!pinned.current.has(n.id)) {
            n.fx = undefined;
            n.fy = undefined;
          }
        }
      }
      if (layout !== prevLayout.current) needsFit.current = true;
      prevLayout.current = layout;
      fgRef.current?.d3ReheatSimulation();
    }, [layout, graphData]);

    // Freeze: fix everyone in place. Unfreeze: release all but user pins (and the ring).
    useEffect(() => {
      if (layout === 'circular') return;
      for (const n of graphData.nodes) {
        if (frozen) {
          n.fx = n.x;
          n.fy = n.y;
        } else if (!pinned.current.has(n.id)) {
          n.fx = undefined;
          n.fy = undefined;
        }
      }
      if (!frozen) fgRef.current?.d3ReheatSimulation();
    }, [frozen, graphData, layout]);

    // While a query trace is shown, "fit" frames the retrieved subgraph instead of everything.
    const fit = useCallback((ms = 600) => {
      const fg = fgRef.current;
      if (!fg || !lastData.current.nodes.length) return;
      const focus = activationRef.current?.focusIds;
      if (focus && focus.size) fg.zoomToFit(ms, 70, (n) => focus.has((n as FNode).id));
      else fg.zoomToFit(ms, 48);
    }, []);

    // A new query trace: frame its subgraph once the merged nodes have a position.
    const fitKey = activation?.fitKey;
    useEffect(() => {
      if (fitKey == null) return;
      const t = window.setTimeout(() => fit(800), 450);
      return () => window.clearTimeout(t);
    }, [fitKey, fit]);

    // Fit once the warm-up layout is on screen (again when the simulation settles, below).
    useEffect(() => {
      if (!size.width || !graphData.nodes.length) return;
      const t = window.setTimeout(() => fit(500), 80);
      return () => window.clearTimeout(t);
    }, [graphData, size.width, size.height, layout, fit]);

    // Selecting a node zooms the camera onto it and its direct neighbours.
    useEffect(() => {
      if (!selectedId) return;
      const n = nodeById.get(selectedId);
      if (!n || !Number.isFinite(n.x) || !Number.isFinite(n.y)) return;
      const keep = new Set([n.id, ...n.neighbours]);
      fgRef.current?.zoomToFit(700, 90, (node) => keep.has((node as FNode).id));
    }, [selectedId, nodeById]);

    // During a query trace the trace decides what is lit; hovering still previews a neighbourhood.
    // the active theme's canvas colours (callbacks below list `mode` so the canvas repaints on a switch)
    const mode = useUiStore((st) => st.resolvedTheme);
    P = PALETTES[mode];
    const highlight = useMemo(
      () => computeHighlight(nodeById, hoverNode, hoverLink, activation ? null : selectedId),
      [hoverNode, hoverLink, selectedId, nodeById, activation]
    );
    const linkIsHot = useCallback((l: FLink) => isHot(highlight, l), [highlight]);

    const drawNode = useCallback(
      (node: FNode, ctx: CanvasRenderingContext2D, k: number) => {
        const x = node.x ?? 0;
        const y = node.y ?? 0;
        const act = activation?.nodes.get(node.id);
        const spot = !!activation?.spotlight.has(node.id);
        const dimmed = highlight
          ? !highlight.nodes.has(node.id)
          : !!activation && !act && !spot;
        const selected = node.id === selectedId;
        const alpha = dimmed ? (activation && !highlight ? 0.1 : 0.14) : 1;
        if (act && !dimmed) {
          // Trace halo: a ripple when the agent reaches the entity, then a steady (reached) or
          // pulsing (matched) glow.
          const t = now();
          const p = revealProgress(act.at, t);
          const seed = act.kind === 'seed';
          const pulse = seed ? 0.5 + 0.5 * Math.sin(t / 260) : 0;
          ctx.save();
          const ripple = Math.min(1, (t - act.at) / 900);
          if (ripple < 1) {
            ctx.beginPath();
            ctx.arc(x, y, node.r + (4 + ripple * 22) / k, 0, Math.PI * 2);
            ctx.lineWidth = 2 / k;
            ctx.strokeStyle = rgba(TRACE_GOLD, (1 - ripple) * 0.8);
            ctx.stroke();
          }
          ctx.shadowColor = rgba(TRACE_GOLD, seed ? 0.9 : 0.6);
          ctx.shadowBlur = (seed ? 14 + 12 * pulse : 8) * p;
          ctx.beginPath();
          ctx.arc(x, y, node.r + (seed ? 3 + 2 * pulse : 2) / k, 0, Math.PI * 2);
          ctx.lineWidth = (seed ? 2.4 : 1.5) / k;
          ctx.strokeStyle = rgba(TRACE_GOLD, (seed ? 1 : 0.75) * p);
          ctx.stroke();
          ctx.restore();
        }
        if (spot) {
          ctx.save();
          ctx.shadowColor = P.glow(0.9);
          ctx.shadowBlur = 22;
          ctx.beginPath();
          ctx.arc(x, y, node.r + 6 / k, 0, Math.PI * 2);
          ctx.lineWidth = 2 / k;
          ctx.strokeStyle = P.hot;
          ctx.stroke();
          ctx.restore();
        }
        ctx.save();
        ctx.globalAlpha = alpha;
        if (selected) {
          ctx.shadowColor = P.glow(0.55);
          ctx.shadowBlur = 16;
        }
        ctx.beginPath();
        ctx.arc(x, y, node.r, 0, Math.PI * 2);
        ctx.fillStyle = node.color;
        ctx.fill();
        ctx.shadowBlur = 0;
        // Surface ring separates touching nodes; selection / search hit get a light ring.
        const ringed = selected || (!activation && node.raw.matched);
        ctx.lineWidth = (selected ? 2.5 : ringed ? 2 : 1.2) / k;
        ctx.strokeStyle = ringed ? P.hot : P.surface;
        ctx.stroke();
        if (pinned.current.has(node.id) && !dimmed) {
          ctx.setLineDash([2 / k, 2 / k]);
          ctx.lineWidth = 1 / k;
          ctx.strokeStyle = P.glow(0.7);
          ctx.beginPath();
          ctx.arc(x, y, node.r + 3 / k, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        // Type icon once the node is big enough on screen to read it.
        const icon = node.r * k >= 7 ? iconPath(node.shape) : null;
        if (icon) {
          const s = (node.r * 1.15) / 24;
          ctx.translate(x - 12 * s, y - 12 * s);
          ctx.scale(s, s);
          ctx.fillStyle = NODE_INK;
          ctx.globalAlpha = alpha * 0.78;
          ctx.fill(icon);
        }
        ctx.restore();
        if (!dimmed) {
          const forced =
            selected ||
            spot ||
            node.id === hoverNode ||
            act?.kind === 'seed' ||
            (!activation && node.raw.matched) ||
            (!!highlight && highlight.nodes.has(node.id));
          labels.current.push({
            node,
            forced,
            boost: !!act,
            accent: spot ? P.hot : act ? rgba(TRACE_GOLD, act.kind === 'seed' ? 0.95 : 0.5) : undefined,
          });
        }
      },
      [highlight, selectedId, hoverNode, activation, mode]
    );

    const paintNodeArea = useCallback((node: FNode, color: string, ctx: CanvasRenderingContext2D, k: number) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(node.x ?? 0, node.y ?? 0, node.r + 3 / k, 0, Math.PI * 2);
      ctx.fill();
    }, []);

    // Labels are drawn after all nodes so no node covers a label. Priority: highlighted nodes,
    // then by connectedness; a label that would collide with one already drawn is skipped, so
    // zooming in reveals more names instead of piling them up.
    const drawLabels = useCallback(
      (ctx: CanvasRenderingContext2D, k: number) => {
        const limit = labelBudget(graphData.nodes.length, k);
        const candidates = labels.current
          .filter((c) => c.forced || c.boost || c.node.rank < limit)
          .sort(
            (a, b) =>
              Number(b.forced) - Number(a.forced) || Number(!!b.boost) - Number(!!a.boost) || a.node.rank - b.node.rank
          );
        const placed: [number, number, number, number][] = [];
        const fontPx = 11 / k;
        const padX = 4 / k;
        const padY = 2 / k;
        for (const { node, forced, accent } of candidates) {
          ctx.font = `${forced ? 600 : 500} ${fontPx}px ${FONT}`;
          const w = ctx.measureText(node.label).width + padX * 2;
          const h = fontPx + padY * 2;
          const x0 = (node.x ?? 0) - w / 2;
          const y0 = (node.y ?? 0) + node.r + 3 / k;
          const box: [number, number, number, number] = [x0, y0, x0 + w, y0 + h];
          const collides = placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]);
          if (collides && !forced) continue;
          placed.push(box);
          ctx.fillStyle = forced ? P.labelBgStrong : P.labelBg;
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(x0, y0, w, h, h / 2);
          else ctx.rect(x0, y0, w, h);
          ctx.fill();
          if (accent) {
            ctx.lineWidth = 1 / k;
            ctx.strokeStyle = accent;
            ctx.stroke();
          }
          ctx.fillStyle = forced ? P.hot : P.text;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(node.label, node.x ?? 0, y0 + h / 2);
        }
        labels.current = [];

        // Relationship captions along their edge, kept upright; highlighted ones first.
        const captions = [...linkLabels.current].sort((a, b) => Number(b.hot) - Number(a.hot));
        for (const { link, hot } of captions) {
          const src = link.source as FNode;
          const tgt = link.target as FNode;
          if (src.x == null || tgt.x == null || src.y == null || tgt.y == null) continue;
          const dx = tgt.x - src.x;
          const dy = tgt.y - src.y;
          const capPx = (hot ? 10 : 9) / k;
          ctx.font = `600 ${capPx}px ${FONT}`;
          const tw = ctx.measureText(link.label).width;
          if (Math.hypot(dx, dy) - src.r - tgt.r < tw + 8 / k) continue; // no room between nodes
          let angle = Math.atan2(dy, dx);
          if (angle > Math.PI / 2 || angle < -Math.PI / 2) angle += Math.PI;
          const mx = src.x + dx / 2;
          const my = src.y + dy / 2;
          // Axis-aligned bounds of the rotated caption, for collision culling.
          const hw = (Math.abs(Math.cos(angle)) * tw + Math.abs(Math.sin(angle)) * capPx) / 2 + 1 / k;
          const hh = (Math.abs(Math.sin(angle)) * tw + Math.abs(Math.cos(angle)) * capPx) / 2 + 1 / k;
          const box: [number, number, number, number] = [mx - hw, my - hh, mx + hw, my + hh];
          if (placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
          placed.push(box);
          ctx.save();
          ctx.translate(mx, my);
          ctx.rotate(angle);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineWidth = 3 / k;
          ctx.strokeStyle = P.surface;
          ctx.strokeText(link.label, 0, 0);
          ctx.fillStyle = hot ? P.text : P.muted;
          ctx.fillText(link.label, 0, 0);
          ctx.restore();
        }
        linkLabels.current = [];
      },
      [graphData, mode]
    );

    // Relationship captions are collected here and drawn with the labels (after the nodes), so
    // they can be culled when they would collide with a name or another caption.
    const drawLink = useCallback(
      (link: FLink, _ctx: CanvasRenderingContext2D, k: number) => {
        if (activation && !highlight) {
          // Name every relationship the agent walked.
          if (activation.links.has(link.id)) linkLabels.current.push({ link, hot: true });
          return;
        }
        const hot = linkIsHot(link);
        if (highlight && !hot) return;
        const small = graphData.links.length <= 40;
        if (!hot && !(showRelationLabels && (k >= 1.6 || small))) return;
        linkLabels.current.push({ link, hot });
      },
      [highlight, linkIsHot, showRelationLabels, graphData, activation, mode]
    );

    const linkColor = useCallback(
      (l: FLink) => {
        if (highlight) return linkIsHot(l) ? P.linkHot : P.linkDim;
        if (!activation) return P.link;
        const act = activation.links.get(l.id);
        if (!act) return P.linkDim;
        const p = revealProgress(act.at, now());
        return rgba(act.kind === 'path' ? TRACE_GOLD : TRACE_CYAN, 0.25 + 0.65 * p);
      },
      [highlight, linkIsHot, activation, mode]
    );
    const linkWidth = useCallback(
      (l: FLink) => {
        if (linkIsHot(l)) return l.width + 1;
        return activation?.links.has(l.id) ? l.width + 1.4 : l.width;
      },
      [linkIsHot, activation]
    );

    useImperativeHandle(ref, () => ({
      zoomBy: (factor: number) => {
        const fg = fgRef.current;
        if (!fg) return;
        fg.zoom(Math.max(0.1, Math.min(12, fg.zoom() * factor)), 300);
      },
      fit: () => fit(600),
      relayout: () => {
        pinned.current.clear();
        if (layout !== 'circular') {
          for (const n of lastData.current.nodes) {
            n.fx = undefined;
            n.fy = undefined;
          }
        }
        needsFit.current = true;
        fgRef.current?.d3ReheatSimulation();
      },
      exportPng: () => {
        const canvas = containerRef.current?.querySelector('canvas');
        if (!canvas) return undefined;
        const out = document.createElement('canvas');
        out.width = canvas.width;
        out.height = canvas.height;
        const ctx = out.getContext('2d');
        if (!ctx) return undefined;
        ctx.fillStyle = P.surface;
        ctx.fillRect(0, 0, out.width, out.height);
        ctx.drawImage(canvas, 0, 0);
        return out.toDataURL('image/png');
      },
    }));

    return (
      <div ref={containerRef} className="absolute inset-0" data-testid="graph-canvas">
        {size.width > 0 && (
          <ForceGraph2D<FNode, FLink>
            ref={fgRef}
            width={size.width}
            height={size.height}
            graphData={graphData}
            backgroundColor="rgba(0,0,0,0)"
            nodeId="id"
            nodeLabel={() => ''}
            linkLabel={() => ''}
            nodeCanvasObjectMode={() => 'replace'}
            nodeCanvasObject={drawNode}
            nodePointerAreaPaint={paintNodeArea}
            onRenderFramePre={() => {
              labels.current = [];
              linkLabels.current = [];
            }}
            onRenderFramePost={drawLabels}
            linkColor={linkColor}
            linkWidth={linkWidth}
            linkDirectionalParticles={(l) => {
              const act = activation?.links.get(l.id);
              return act ? (act.kind === 'path' ? 3 : 2) : 0;
            }}
            linkDirectionalParticleColor={(l) =>
              activation?.links.get(l.id)?.kind === 'theme' ? TRACE_CYAN : TRACE_GOLD
            }
            linkDirectionalParticleWidth={3}
            linkDirectionalParticleSpeed={0.006}
            autoPauseRedraw={!activation}
            linkCanvasObjectMode={() => 'after'}
            linkCanvasObject={drawLink}
            linkHoverPrecision={6}
            minZoom={0.1}
            maxZoom={12}
            warmupTicks={Math.min(160, 40 + graphData.nodes.length)}
            cooldownTime={6000}
            d3AlphaDecay={0.028}
            d3VelocityDecay={0.38}
            onEngineStop={() => {
              if (needsFit.current) {
                needsFit.current = false;
                fit(700);
              }
            }}
            onNodeHover={(n) => setHoverNode(n ? n.id : null)}
            onLinkHover={(l) => setHoverLink(l ?? null)}
            onNodeClick={(n) => onSelectNode(n.id)}
            onNodeRightClick={(n) => onFocusNode(n.id)}
            onLinkClick={(l) => onSelectEdge(l.raw)}
            onBackgroundClick={() => onSelectNode(null)}
            onNodeDragEnd={(n) => {
              // Dropping a node pins it where the user put it.
              n.fx = n.x;
              n.fy = n.y;
              pinned.current.add(n.id);
            }}
            showPointerCursor={(obj) => !!obj}
          />
        )}
      </div>
    );
  }
);
GraphCanvas.displayName = 'GraphCanvas';
