import { useUiStore } from '@/stores/uiStore';
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import ForceGraph3D, { ForceGraphMethods, LinkObject, NodeObject } from 'react-force-graph-3d';
import * as THREE from 'three';
import SpriteText from 'three-spritetext';
import { forceCollide, forceX, forceY, forceZ } from 'd3-force-3d';
import { GROUP_ORDER } from './graphEncoding';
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
  linkIsHot,
  revealProgress,
} from './graphModel';

type FNode = SimNode & NodeObject;
type FLink = SimLink & LinkObject;

interface NodeVisual {
  sphere: THREE.Mesh<THREE.SphereGeometry, THREE.MeshLambertMaterial>;
  /** Gold glow shell shown while the node is part of a query trace. */
  halo: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  label: SpriteText;
}

/** Scene colours per theme (WebGL cannot read CSS variables). */
const PALETTES3D = {
  dark: { surface: '#0B0D12', link: '#5B6270', linkDim: '#1A1E28', linkHot: '#E5E7EB', text: '#E5E7EB', hot: '#FFFFFF',
    seed: '#FDE7B0', linkText: '#C7CBD3', labelBg: 'rgba(11,13,18,0.72)', linkLabelBg: 'rgba(11,13,18,0.8)' },
  light: { surface: '#F4F5F8', link: '#94A3B8', linkDim: '#E2E6EC', linkHot: '#1F2430', text: '#1F2430', hot: '#111827',
    seed: '#8A5A00', linkText: '#3B4250', labelBg: 'rgba(255,255,255,0.85)', linkLabelBg: 'rgba(255,255,255,0.9)' },
};
const FONT = 'Inter, ui-sans-serif, system-ui, sans-serif';

/**
 * Three-dimensional view of the same graph: lit spheres (group colour), camera-facing name
 * labels, relationship captions on highlighted edges, orbit/zoom/pan camera, and the same
 * physics, layouts, pinning and selection model as the 2D canvas.
 */
const GraphCanvas3D = forwardRef<GraphCanvasHandle, GraphCanvasProps>(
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
    const visuals = useRef(new Map<string, NodeVisual>());
    const linkLabels = useRef(new Map<string, SpriteText>());
    const needsFit = useRef(true);
    const activationRef = useRef(activation);
    activationRef.current = activation;
    const styleRef = useRef<{
      styleNode: (n: FNode, v: NodeVisual) => void;
      styleLink: (l: FLink, s: SpriteText) => void;
    } | null>(null);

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

    const disposeVisuals = () => {
      for (const v of visuals.current.values()) {
        v.sphere.geometry.dispose();
        v.sphere.material.dispose();
        v.halo.geometry.dispose();
        v.halo.material.dispose();
        v.label.material.dispose();
      }
      for (const s of linkLabels.current.values()) s.material.dispose();
      visuals.current.clear();
      linkLabels.current.clear();
    };
    useEffect(() => disposeVisuals, []);

    const graphData = useMemo(() => {
      disposeVisuals();
      const data = buildSimData(nodes, edges, lastData.current, pinned.current);
      needsFit.current = true;
      lastData.current = data;
      return data as { nodes: FNode[]; links: FLink[] };
    }, [nodes, edges]);

    const nodeById = useMemo(() => new Map(graphData.nodes.map((n) => [n.id, n])), [graphData]);
    const labelAll = graphData.nodes.length <= 60;
    const labelLimit = labelAll ? graphData.nodes.length : Math.max(10, Math.round(graphData.nodes.length * 0.1));

    // Node objects are built once per data set; highlight changes only mutate materials.
    const mode = useUiStore((st) => st.resolvedTheme);
    const P = PALETTES3D[mode];
    const nodeObject = useCallback(
      (node: FNode) => {
        const cached = visuals.current.get(node.id);
        if (cached) return cached.sphere.parent!;
        const group = new THREE.Group();
        const material = new THREE.MeshLambertMaterial({
          color: node.color,
          emissive: new THREE.Color(node.color),
          emissiveIntensity: node.raw.matched ? 0.45 : 0.18,
          transparent: true,
          opacity: 0.95,
        });
        const sphere = new THREE.Mesh(new THREE.SphereGeometry(node.r, 24, 16), material);
        const label = new SpriteText(node.label, 6, P.text);
        label.fontFace = FONT;
        label.fontWeight = '600';
        label.backgroundColor = P.labelBg;
        label.padding = [3, 1.5];
        label.borderRadius = 2.5;
        label.position.set(0, -(node.r + 6), 0);
        label.visible = node.rank < labelLimit;
        const halo = new THREE.Mesh(
          new THREE.SphereGeometry(node.r * 1.7, 24, 16),
          new THREE.MeshBasicMaterial({
            color: TRACE_GOLD,
            transparent: true,
            opacity: 0,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          })
        );
        halo.visible = false;
        group.add(halo);
        group.add(sphere);
        group.add(label);
        const visual = { sphere, halo, label };
        visuals.current.set(node.id, visual);
        styleRef.current?.styleNode(node, visual);
        return group;
      },
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [graphData]
    );

    const linkObject = useCallback(
      (link: FLink) => {
        let sprite = linkLabels.current.get(link.id);
        if (!sprite) {
          sprite = new SpriteText(link.label, 4, P.linkText);
          sprite.fontFace = FONT;
          sprite.fontWeight = '600';
          sprite.backgroundColor = P.linkLabelBg;
          sprite.padding = [1.5, 0.8];
          sprite.borderRadius = 2;
          sprite.visible = false;
          linkLabels.current.set(link.id, sprite);
          styleRef.current?.styleLink(link, sprite);
        }
        return sprite;
      },
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [graphData]
    );

    const placeLinkLabel = useCallback(
      (obj: THREE.Object3D, coords: { start: { x: number; y: number; z: number }; end: { x: number; y: number; z: number } }) => {
        obj.position.set(
          (coords.start.x + coords.end.x) / 2,
          (coords.start.y + coords.end.y) / 2,
          (coords.start.z + coords.end.z) / 2
        );
        return true;
      },
      []
    );

    // During a query trace the trace decides what is lit; hovering still previews a neighbourhood.
    const highlight = useMemo(
      () => computeHighlight(nodeById, hoverNode, hoverLink, activation ? null : selectedId),
      [hoverNode, hoverLink, selectedId, nodeById, activation]
    );

    // Highlight / selection / trace styling for one node object. Used by the effect below and when
    // the engine creates an object (objects are built lazily, possibly after the effect ran).
    const styleNode = useCallback(
      (n: FNode, v: NodeVisual) => {
        const act = activation?.nodes.get(n.id);
        const spot = !!activation?.spotlight.has(n.id);
        const inFocus = highlight ? highlight.nodes.has(n.id) : !activation || !!act || spot;
        const selected = n.id === selectedId;
        v.sphere.material.opacity = inFocus ? 0.95 : activation && !highlight ? 0.07 : 0.1;
        v.sphere.material.emissiveIntensity = selected || spot ? 0.75 : act || (!activation && n.raw.matched) ? 0.45 : 0.18;
        v.sphere.scale.setScalar(selected || spot ? 1.3 : n.id === hoverNode ? 1.15 : 1);
        v.halo.visible = inFocus && (!!act || spot);
        v.halo.material.color.set(spot ? P.hot : TRACE_GOLD);
        v.label.visible =
          inFocus && (!!highlight || !!act || spot || (!activation && n.raw.matched) || (!activation && n.rank < labelLimit));
        v.label.color = selected || spot ? P.hot : act?.kind === 'seed' ? P.seed : P.text;
        if (v.label.backgroundColor !== P.labelBg) v.label.backgroundColor = P.labelBg;
        // Traced entities get larger names: the camera frames the whole retrieved subgraph.
        const textHeight = act || spot ? (act?.kind === 'seed' || spot ? 10 : 8) : 6;
        if (v.label.textHeight !== textHeight) {
          v.label.textHeight = textHeight;
          v.label.position.set(0, -(n.r + textHeight), 0);
        }
      },
      [highlight, selectedId, hoverNode, labelLimit, activation, P]
    );
    const styleLink = useCallback(
      (l: FLink, sprite: SpriteText) => {
        const showAll = showRelationLabels && graphData.links.length <= 40 && !highlight && !activation;
        sprite.visible = highlight ? linkIsHot(highlight, l) : activation ? activation.links.has(l.id) : showAll;
        if (sprite.color !== P.linkText) {
          sprite.color = P.linkText;
          sprite.backgroundColor = P.linkLabelBg;
        }
      },
      [highlight, activation, showRelationLabels, graphData, P]
    );
    styleRef.current = { styleNode, styleLink };

    useEffect(() => {
      for (const n of graphData.nodes) {
        const v = visuals.current.get(n.id);
        if (v) styleNode(n, v);
      }
      for (const l of graphData.links) {
        const sprite = linkLabels.current.get(l.id);
        if (sprite) styleLink(l, sprite);
      }
    }, [graphData, styleNode, styleLink]);

    // Halo animation while a trace is shown: fade in as reached, matched entities keep pulsing.
    useEffect(() => {
      if (!activation) return;
      let frame = 0;
      const tick = () => {
        const t = performance.now();
        for (const [id, act] of activation.nodes) {
          const v = visuals.current.get(id);
          if (!v || !v.halo.visible) continue;
          const p = revealProgress(act.at, t);
          const seed = act.kind === 'seed';
          const pulse = seed ? 0.5 + 0.5 * Math.sin(t / 260) : 0;
          v.halo.material.opacity = (seed ? 0.22 + 0.16 * pulse : 0.14) * p;
          v.halo.scale.setScalar((seed ? 1 + 0.12 * pulse : 0.9) * (0.6 + 0.4 * p));
        }
        for (const id of activation.spotlight) {
          const v = visuals.current.get(id);
          if (v && v.halo.visible && !activation.nodes.has(id)) v.halo.material.opacity = 0.3;
        }
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(frame);
    }, [activation, graphData]);

    // Forces: charge + link + collision; centring (force) or group anchors (clustered).
    useEffect(() => {
      const fg = fgRef.current;
      if (!fg) return;
      const count = graphData.nodes.length;
      fg.d3Force('charge')?.strength(-physics.repulsion).distanceMax(600);
      fg.d3Force('link')?.distance(
        (l: FLink) => physics.linkDistance + (l.source as FNode).r + (l.target as FNode).r
      );
      fg.d3Force('collide', forceCollide<FNode>((n) => n.r + 3).iterations(2) as any);
      const clustered = layout === 'clustered';
      const pull = clustered ? CLUSTER_STRENGTH : physics.gravity;
      fg.d3Force('x', forceX<FNode>((n) => (clustered ? groupAnchor(n.group, count).x : 0)).strength(pull) as any);
      fg.d3Force('y', forceY<FNode>((n) => (clustered ? groupAnchor(n.group, count).y : 0)).strength(pull) as any);
      fg.d3Force('z', forceZ<FNode>(0).strength(pull) as any);
      fg.d3ReheatSimulation();
    }, [physics, layout, graphData, size.width]);

    // Circular layout: a ring in the XY plane.
    const prevLayout = useRef(layout);
    useEffect(() => {
      if (layout === 'circular') {
        const positions = circularPositions(graphData.nodes, GROUP_ORDER);
        for (const n of graphData.nodes) {
          const p = positions.get(n.id)!;
          n.fx = p.x;
          n.fy = p.y;
          n.fz = 0;
        }
      } else if (prevLayout.current === 'circular') {
        for (const n of graphData.nodes) {
          if (!pinned.current.has(n.id)) {
            n.fx = undefined;
            n.fy = undefined;
            n.fz = undefined;
          }
        }
      }
      if (layout !== prevLayout.current) needsFit.current = true;
      prevLayout.current = layout;
      fgRef.current?.d3ReheatSimulation();
    }, [layout, graphData]);

    useEffect(() => {
      if (layout === 'circular') return;
      for (const n of graphData.nodes) {
        if (frozen) {
          n.fx = n.x;
          n.fy = n.y;
          n.fz = n.z;
        } else if (!pinned.current.has(n.id)) {
          n.fx = undefined;
          n.fy = undefined;
          n.fz = undefined;
        }
      }
      if (!frozen) fgRef.current?.d3ReheatSimulation();
    }, [frozen, graphData, layout]);

    // While a query trace is shown, "fit" frames the retrieved subgraph instead of everything.
    const fit = useCallback((ms = 800) => {
      if (!lastData.current.nodes.length) return;
      const focus = activationRef.current?.focusIds;
      if (focus && focus.size) fgRef.current?.zoomToFit(ms, 60, (n) => focus.has((n as FNode).id));
      else fgRef.current?.zoomToFit(ms, 60);
    }, []);

    const fitKey = activation?.fitKey;
    useEffect(() => {
      if (fitKey == null) return;
      const t = window.setTimeout(() => fit(1000), 500);
      return () => window.clearTimeout(t);
    }, [fitKey, fit]);

    useEffect(() => {
      if (!size.width || !graphData.nodes.length) return;
      const t = window.setTimeout(() => fit(600), 120);
      return () => window.clearTimeout(t);
    }, [graphData, size.width, size.height, layout, fit]);

    // Fly the camera to a selected node.
    useEffect(() => {
      if (!selectedId) return;
      const n = nodeById.get(selectedId);
      const fg = fgRef.current;
      if (!n || !fg || n.x == null || n.y == null || n.z == null) return;
      const distance = 90 + n.r * 5;
      const norm = Math.hypot(n.x, n.y, n.z);
      const target = { x: n.x, y: n.y, z: n.z };
      const position =
        norm < 1
          ? { x: n.x, y: n.y, z: n.z + distance }
          : { x: n.x * (1 + distance / norm), y: n.y * (1 + distance / norm), z: n.z * (1 + distance / norm) };
      fg.cameraPosition(position, target, 1000);
    }, [selectedId, nodeById]);

    useImperativeHandle(ref, () => ({
      zoomBy: (factor: number) => {
        const fg = fgRef.current;
        if (!fg) return;
        const camera = fg.camera();
        const target: THREE.Vector3 = (fg.controls() as { target?: THREE.Vector3 }).target ?? new THREE.Vector3();
        const offset = camera.position.clone().sub(target).divideScalar(factor);
        const next = target.clone().add(offset);
        fg.cameraPosition({ x: next.x, y: next.y, z: next.z }, { x: target.x, y: target.y, z: target.z }, 300);
      },
      fit: () => fit(800),
      relayout: () => {
        pinned.current.clear();
        if (layout !== 'circular') {
          for (const n of lastData.current.nodes) {
            n.fx = undefined;
            n.fy = undefined;
            n.fz = undefined;
          }
        }
        needsFit.current = true;
        fgRef.current?.d3ReheatSimulation();
      },
      exportPng: () => fgRef.current?.renderer().domElement.toDataURL('image/png'),
    }));

    return (
      <div
        ref={containerRef}
        className="absolute inset-0"
        data-testid="graph-canvas-3d"
        style={{ cursor: hoverNode || hoverLink ? 'pointer' : 'grab' }}
      >
        {size.width > 0 && (
          <ForceGraph3D<FNode, FLink>
            ref={fgRef}
            width={size.width}
            height={size.height}
            graphData={graphData}
            backgroundColor={P.surface}
            showNavInfo={false}
            rendererConfig={{ antialias: true, preserveDrawingBuffer: true }}
            nodeId="id"
            nodeLabel={() => ''}
            linkLabel={() => ''}
            nodeThreeObject={nodeObject}
            linkThreeObject={linkObject}
            linkThreeObjectExtend
            linkPositionUpdate={placeLinkLabel as any}
            linkColor={(l) => {
              if (highlight) return linkIsHot(highlight, l) ? P.linkHot : P.linkDim;
              if (!activation) return P.link;
              const act = activation.links.get(l.id);
              return act ? (act.kind === 'path' ? TRACE_GOLD : TRACE_CYAN) : P.linkDim;
            }}
            linkWidth={(l) => (linkIsHot(highlight, l) ? 1.1 : activation?.links.has(l.id) ? 1.3 : 0)}
            linkOpacity={activation ? 0.75 : 0.55}
            linkDirectionalParticles={(l) => {
              const act = activation?.links.get(l.id);
              return act ? (act.kind === 'path' ? 4 : 2) : 0;
            }}
            linkDirectionalParticleColor={(l) =>
              activation?.links.get(l.id)?.kind === 'theme' ? TRACE_CYAN : TRACE_GOLD
            }
            linkDirectionalParticleWidth={2.4}
            linkDirectionalParticleSpeed={0.006}
            warmupTicks={Math.min(160, 40 + graphData.nodes.length)}
            cooldownTime={8000}
            d3AlphaDecay={0.028}
            d3VelocityDecay={0.38}
            onEngineStop={() => {
              if (needsFit.current) {
                needsFit.current = false;
                fit(900);
              }
            }}
            onNodeHover={(n) => setHoverNode(n ? n.id : null)}
            onLinkHover={(l) => setHoverLink(l ?? null)}
            onNodeClick={(n) => onSelectNode(n.id)}
            onNodeRightClick={(n) => onFocusNode(n.id)}
            onLinkClick={(l) => onSelectEdge(l.raw)}
            onBackgroundClick={() => onSelectNode(null)}
            onNodeDragEnd={(n) => {
              n.fx = n.x;
              n.fy = n.y;
              n.fz = n.z;
              pinned.current.add(n.id);
            }}
          />
        )}
      </div>
    );
  }
);
GraphCanvas3D.displayName = 'GraphCanvas3D';

export default GraphCanvas3D;
