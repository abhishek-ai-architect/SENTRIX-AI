import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  Box,
  Crosshair,
  Download,
  Expand,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Network,
  Orbit,
  Plus,
  RotateCcw,
  ScanSearch,
  Search,
  SlidersHorizontal,
  Square,
  Table2,
  X,
} from 'lucide-react';
import { clsx } from 'clsx';
import { api } from '@/services/api/apiClient';
import { GraphEdge, GraphNode } from '@/types';
import { EntityInspector, RelationInspector } from './EntityInspector';
import { GraphCanvas } from './GraphCanvas';
import { GraphErrorBoundary } from './GraphErrorBoundary';
import { GraphCanvasHandle } from './graphModel';
import { DEFAULT_PHYSICS, GraphLayout, PHYSICS_LIMITS, PhysicsSettings } from './graphPhysics';
import { PhysicsPanel } from './PhysicsPanel';
import { ShapeGlyph } from './ShapeGlyph';
import { legendEntries, typeMeta } from './graphEncoding';
import { GraphAskBar, GraphTracePanel } from './GraphAskPanel';
import { useGraphAsk } from './useGraphAsk';

const LIMITS = [50, 100, 250, 400, 600];
const GraphCanvas3D = lazy(() => import('./GraphCanvas3D'));
type Dimension = '2d' | '3d';
const DIMENSION_KEY = 'sentrix_graph_dimension';

const LAYOUTS: { key: GraphLayout; label: string; hint: string }[] = [
  { key: 'force', label: 'Force', hint: 'Physics simulation: connected entities attract, all others repel' },
  { key: 'clustered', label: 'Clustered', hint: 'Pull each group (attack / exposure / defense) into its own region' },
  { key: 'circular', label: 'Circular', hint: 'One ring ordered by group, then by connections' },
];

function useDebounced<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

export const KnowledgeGraphPage: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const documentId = params.get('doc') ?? '';
  const focusId = params.get('focus');
  const depth = Number(params.get('depth') ?? 1) === 2 ? 2 : 1;

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounced(search.trim());
  const [hiddenTypes, setHiddenTypes] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(100);
  const [layout, setLayout] = useState<GraphLayout>('force');
  const [showRelationLabels, setShowRelationLabels] = useState(true);
  const [physics, setPhysics] = useState<PhysicsSettings>(DEFAULT_PHYSICS);
  const [frozen, setFrozen] = useState(false);
  const [physicsOpen, setPhysicsOpen] = useState(false);
  const [dimension, setDimension] = useState<Dimension>(() =>
    typeof localStorage !== 'undefined' && localStorage.getItem(DIMENSION_KEY) === '3d' ? '3d' : '2d'
  );
  const changeDimension = (d: Dimension) => {
    setDimension(d);
    try {
      localStorage.setItem(DIMENSION_KEY, d);
    } catch {
      /* storage unavailable */
    }
  };
  const [view, setView] = useState<'graph' | 'table'>('graph');
  const [selectedId, setSelectedId] = useState<string | null>(focusId);
  const [selectedEdge, setSelectedEdge] = useState<GraphEdge | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const canvasRef = useRef<GraphCanvasHandle>(null);
  const shellRef = useRef<HTMLDivElement>(null);

  const allTypes = useMemo(() => legendEntries().flatMap((g) => g.types.map((t) => t.key)), []);
  const visibleTypes = useMemo(() => allTypes.filter((t) => !hiddenTypes.has(t)), [allTypes, hiddenTypes]);

  const { data, isLoading, isFetching, isError, error } = useQuery({
    queryKey: ['knowledgeGraph', documentId, [...hiddenTypes].sort().join(','), debouncedSearch, limit, focusId, depth],
    queryFn: () =>
      api.exploreKnowledgeGraph({
        documentId: documentId || undefined,
        types: hiddenTypes.size ? visibleTypes : undefined,
        q: focusId ? undefined : debouncedSearch || undefined,
        limit,
        focus: focusId ?? undefined,
        depth,
      }),
    placeholderData: keepPreviousData, // keep the old graph on screen while filters change
    // Pick up newly trained documents without a reload. Responses are structurally shared, so an
    // unchanged graph keeps the same object identity and the canvas does not re-layout.
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  });

  const ask = useGraphAsk();
  const subgraph = ask.state.subgraph;
  const asking = ask.state.status !== 'idle';

  // The retrieved subgraph is merged into the view, so every entity the agent touched is on the
  // canvas even when the current filters / node limit would hide it.
  const baseNodes = data?.nodes;
  const baseEdges = data?.edges;
  const nodes = useMemo<GraphNode[]>(() => {
    const base = baseNodes ?? [];
    if (!subgraph?.nodes.length) return base;
    const have = new Set(base.map((n) => n.id));
    const extra = subgraph.nodes.filter((n) => !have.has(n.id)).map((n) => ({ ...n, matched: false }));
    return extra.length ? [...base, ...extra] : base;
  }, [baseNodes, subgraph]);
  const edges = useMemo<GraphEdge[]>(() => {
    const base = baseEdges ?? [];
    if (!subgraph?.edges.length) return base;
    const have = new Set(base.map((e) => e.id));
    const extra = subgraph.edges.filter((e) => !have.has(e.id));
    return extra.length ? [...base, ...extra] : base;
  }, [baseEdges, subgraph]);
  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const setParam = useCallback(
    (key: string, value: string | null) => {
      const next = new URLSearchParams(params);
      if (value) next.set(key, value);
      else next.delete(key);
      if (key === 'focus' && !value) next.delete('depth');
      setParams(next, { replace: true });
    },
    [params, setParams]
  );

  const selectNode = useCallback((id: string | null) => {
    setSelectedEdge(null);
    setSelectedId(id);
  }, []);
  const selectEdge = useCallback((edge: GraphEdge) => {
    setSelectedId(null);
    setSelectedEdge(edge);
  }, []);
  const focusOn = useCallback(
    (id: string) => {
      setSearch('');
      setSelectedId(id);
      setParam('focus', id);
    },
    [setParam]
  );
  // Selecting a neighbour that is outside the current view re-centres the view on it.
  const selectOrFocus = useCallback(
    (id: string) => (nodeMap.has(id) ? selectNode(id) : focusOn(id)),
    [nodeMap, selectNode, focusOn]
  );

  const toggleType = (type: string) =>
    setHiddenTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  const soloGroup = (types: string[]) => setHiddenTypes(new Set(allTypes.filter((t) => !types.includes(t))));

  const isFiltered = !!(focusId || documentId || debouncedSearch || search || hiddenTypes.size);
  // One action back to the complete graph: clears focus, document, search, type filters and the
  // selection, then fits the camera.
  const showAll = useCallback(() => {
    setSearch('');
    setHiddenTypes(new Set());
    setSelectedId(null);
    setSelectedEdge(null);
    const next = new URLSearchParams(params);
    ['focus', 'depth', 'doc'].forEach((k) => next.delete(k));
    setParams(next, { replace: true });
    window.setTimeout(() => canvasRef.current?.fit(), 50);
  }, [params, setParams]);

  // Esc steps back: selection -> neighbourhood focus -> all filters.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName) && target.getAttribute('aria-label') !== 'Search entities') return;
      if (physicsOpen) setPhysicsOpen(false);
      else if (selectedId || selectedEdge) selectNode(null);
      else if (asking) ask.clear();
      else if (focusId) setParam('focus', null);
      else if (isFiltered) showAll();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [physicsOpen, selectedId, selectedEdge, focusId, isFiltered, selectNode, setParam, showAll, asking, ask]);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === shellRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else shellRef.current?.requestFullscreen?.();
  };
  const exportPng = () => {
    const url = canvasRef.current?.exportPng();
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = `sentrix-knowledge-graph-${new Date().toISOString().slice(0, 10)}.png`;
    a.click();
  };

  const focusNode = focusId ? nodeMap.get(focusId) : undefined;
  const indexEmpty = !isLoading && !!data && data.total_nodes === 0 && !documentId && !debouncedSearch && !focusId && !hiddenTypes.size;
  const inspectorOpen = !!selectedId || !!selectedEdge;
  const sortedNodes = useMemo(() => [...nodes].sort((a, b) => b.degree - a.degree), [nodes]);
  const suggestions = useMemo(() => {
    const top = (baseNodes ?? []).slice().sort((a, b) => b.degree - a.degree);
    const pick = (types: string[]) => top.find((n) => types.includes(n.entity_type));
    const out: string[] = [];
    const technique = pick(['TECHNIQUE', 'ATTACK_PATTERN']);
    const threat = pick(['THREAT_ACTOR', 'MALWARE', 'TOOL']);
    const defense = pick(['MITIGATION']);
    if (technique) out.push(`How do we detect ${technique.name}?`);
    if (threat) out.push(`What do we know about ${threat.name}?`);
    if (defense) out.push(`What does ${defense.name} protect against?`);
    if (!out.length && top[0]) out.push(`What do we know about ${top[0].name}?`);
    return out.slice(0, 3);
  }, [baseNodes]);
  const spotlight = ask.setSpotlight;
  const setSpotlightIds = useCallback((ids: string[]) => spotlight(new Set(ids)), [spotlight]);

  const canvasProps = {
    nodes,
    edges,
    layout,
    physics,
    frozen,
    showRelationLabels,
    selectedId,
    onSelectNode: selectNode,
    onSelectEdge: selectEdge,
    onFocusNode: focusOn,
    activation: ask.activation,
  };

  return (
    <div ref={shellRef} className={clsx('flex flex-col gap-4', fullscreen ? 'h-screen p-4 bg-[#0B0D12]' : 'h-[calc(100vh-7.5rem)]')}>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            to="/knowledge"
            aria-label="Back to knowledge base"
            className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/[0.06]"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <Network className="w-5 h-5 text-indigo-400" />
              <h2 className="text-lg font-bold text-white">Knowledge Graph</h2>
              {isFetching && <Loader2 className="w-3.5 h-3.5 text-neutral-500 animate-spin" aria-label="Updating" />}
            </div>
            <p className="text-xs text-neutral-400 mt-0.5">
              Entities and relationships extracted from trained documents — exactly what the SOC agents retrieve from.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div role="tablist" aria-label="View" className="flex p-0.5 rounded-lg bg-[#12151E] border border-white/[0.06]">
            {(
              [
                { key: 'graph', label: 'Graph', icon: Orbit },
                { key: 'table', label: 'Table', icon: Table2 },
              ] as const
            ).map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                role="tab"
                aria-selected={view === key}
                onClick={() => setView(key)}
                className={clsx(
                  'flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs transition-colors',
                  view === key ? 'bg-indigo-600 text-white' : 'text-neutral-400 hover:text-white'
                )}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={exportPng}
            disabled={view !== 'graph' || !nodes.length}
            className="p-2 rounded-lg text-neutral-400 hover:text-white bg-[#12151E] border border-white/[0.06] disabled:opacity-40"
            aria-label="Export graph as PNG"
            title="Export PNG"
          >
            <Download className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="p-2 rounded-lg text-neutral-400 hover:text-white bg-[#12151E] border border-white/[0.06]"
            aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}
            title={fullscreen ? 'Exit full screen' : 'Full screen'}
          >
            {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex gap-4">
        {/* Filters & legend */}
        <aside className="w-64 shrink-0 hidden md:flex flex-col gap-4 overflow-y-auto pr-1" aria-label="Graph filters">
          <div className="relative">
            <Search className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                if (focusId) setParam('focus', null);
              }}
              placeholder="Search entities…"
              aria-label="Search entities"
              className="w-full bg-[#12151E] border border-white/[0.08] rounded-lg pl-9 pr-8 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-neutral-500 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div>
            <label htmlFor="kg-doc" className="block text-[10px] font-mono uppercase tracking-wider text-neutral-500 mb-1">
              Document
            </label>
            <select
              id="kg-doc"
              value={documentId}
              onChange={(e) => setParam('doc', e.target.value || null)}
              className="w-full bg-[#12151E] border border-white/[0.08] rounded-lg px-2.5 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
            >
              <option value="">All trained documents</option>
              {data?.documents.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono uppercase tracking-wider text-neutral-500">Entity types</span>
              {hiddenTypes.size > 0 && (
                <button type="button" onClick={() => setHiddenTypes(new Set())} className="text-[10px] text-indigo-400 hover:underline">
                  Show all
                </button>
              )}
            </div>
            {legendEntries().map((group) => (
              <div key={group.group}>
                <button
                  type="button"
                  onClick={() => soloGroup(group.types.map((t) => t.key))}
                  title={`Show only ${group.label}`}
                  className="flex items-center gap-2 mb-1 group"
                >
                  <span className="w-2.5 h-2.5 rounded-full" style={{ background: group.color }} aria-hidden="true" />
                  <span className="text-[11px] font-semibold text-neutral-200 group-hover:text-white">{group.label}</span>
                </button>
                <ul className="space-y-0.5">
                  {group.types.map((t) => {
                    const count = data?.type_counts[t.key] ?? 0;
                    const hidden = hiddenTypes.has(t.key);
                    return (
                      <li key={t.key}>
                        <button
                          type="button"
                          onClick={() => toggleType(t.key)}
                          aria-pressed={!hidden}
                          disabled={count === 0 && !hidden}
                          className={clsx(
                            'w-full flex items-center justify-between gap-2 px-2 py-1 rounded-md text-xs transition-colors',
                            hidden ? 'text-neutral-500' : 'text-neutral-300 hover:bg-white/[0.04]',
                            count === 0 && 'opacity-40'
                          )}
                        >
                          <span className="flex items-center gap-2">
                            <ShapeGlyph type={t.key} size={11} muted={hidden} />
                            <span className={clsx(hidden && 'line-through')}>{t.label}</span>
                          </span>
                          <span className="font-mono text-[11px] text-neutral-400 tabular-nums">{count}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>

          <div>
            <label htmlFor="kg-limit" className="block text-[10px] font-mono uppercase tracking-wider text-neutral-500 mb-1">
              Max nodes (most connected first)
            </label>
            <select
              id="kg-limit"
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
              className="w-full bg-[#12151E] border border-white/[0.08] rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
            >
              {LIMITS.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </div>

          <div>
            <span className="block text-[10px] font-mono uppercase tracking-wider text-neutral-500 mb-1">Layout</span>
            <div className="flex rounded-lg bg-[#12151E] border border-white/[0.08] p-0.5" role="group" aria-label="Layout">
              {LAYOUTS.map(({ key, label, hint }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setLayout(key)}
                  aria-pressed={layout === key}
                  title={hint}
                  className={clsx(
                    'flex-1 py-1 rounded-md text-[11px] font-medium transition-colors',
                    layout === key ? 'bg-indigo-600 text-white' : 'text-neutral-400 hover:text-white'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="mt-1 text-[10px] text-neutral-500 leading-snug">{LAYOUTS.find((l) => l.key === layout)?.hint}</p>
          </div>

          <label className="flex items-center justify-between gap-2 px-1 text-xs text-neutral-300 cursor-pointer select-none">
            <span className="flex flex-col">
              <span>Relationship labels</span>
              <span className="text-[10px] text-neutral-500">
                Hover/selection always; all edges when zoomed in
              </span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={showRelationLabels}
              aria-label="Relationship labels"
              onClick={() => setShowRelationLabels((v) => !v)}
              className={clsx(
                'relative w-8 h-[18px] rounded-full transition-colors',
                showRelationLabels ? 'bg-indigo-600' : 'bg-white/[0.12]'
              )}
            >
              <motion.span
                layout
                transition={{ type: 'spring', stiffness: 500, damping: 32 }}
                className={clsx(
                  'absolute top-[2px] w-[14px] h-[14px] rounded-full bg-white',
                  showRelationLabels ? 'right-[2px]' : 'left-[2px]'
                )}
              />
            </button>
          </label>
        </aside>

        {/* Canvas / table */}
        <section className="relative flex-1 min-w-0 rounded-xl bg-[#0B0D12] border border-white/[0.06] overflow-hidden" aria-label="Knowledge graph">
          {/* Focus chip */}
          <AnimatePresence>
            {focusId && (
              <motion.div
                initial={{ y: -12, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: -12, opacity: 0 }}
                className="absolute top-3 left-3 z-10 flex items-center gap-2 pl-3 pr-1 py-1 rounded-full bg-indigo-500/15 border border-indigo-500/40 backdrop-blur"
              >
                <Crosshair className="w-3.5 h-3.5 text-indigo-300" />
                <span className="text-xs text-white">
                  Neighbourhood of <strong>{focusNode?.name ?? '…'}</strong>
                </span>
                <div className="flex rounded-full bg-black/30 p-0.5" role="group" aria-label="Hops">
                  {[1, 2].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setParam('depth', d === 1 ? null : '2')}
                      aria-pressed={depth === d}
                      className={clsx(
                        'px-2 py-0.5 rounded-full text-[10px] font-mono',
                        depth === d ? 'bg-indigo-600 text-white' : 'text-neutral-300'
                      )}
                    >
                      {d}-hop
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setParam('focus', null)}
                  aria-label="Exit neighbourhood view"
                  className="p-1 rounded-full text-neutral-300 hover:text-white hover:bg-white/10"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Back to the complete graph */}
          <AnimatePresence>
            {(isFiltered || selectedId || selectedEdge) && view === 'graph' && (
              <motion.button
                type="button"
                onClick={showAll}
                initial={{ y: -12, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: -12, opacity: 0 }}
                className={clsx(
                  'absolute left-3 z-10 flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium text-white bg-[#151924]/90 border border-white/[0.12] hover:border-indigo-400/60 hover:bg-indigo-500/15 backdrop-blur',
                  focusId ? 'top-14' : 'top-3'
                )}
                title="Clear focus, filters and selection (Esc)"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Show all nodes
              </motion.button>
            )}
          </AnimatePresence>

          {isError ? (
            <div className="h-full flex items-center justify-center text-sm text-red-300 p-6 text-center">
              {(error as Error)?.message || 'Could not load the knowledge graph.'}
            </div>
          ) : isLoading ? (
            <div className="h-full flex flex-col items-center justify-center gap-3 text-neutral-400">
              <motion.div animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 2.4, ease: 'linear' }}>
                <Network className="w-8 h-8 text-indigo-400" />
              </motion.div>
              <span className="text-xs">Loading knowledge graph…</span>
            </div>
          ) : indexEmpty ? (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-center p-6">
              <Network className="w-10 h-10 text-neutral-600" />
              <p className="text-sm text-neutral-200">No trained knowledge yet</p>
              <p className="text-xs text-neutral-500 max-w-sm">
                Upload a document in the knowledge base and click <strong>Start training</strong> to build graph nodes.
              </p>
              <Link to="/knowledge" className="mt-2 text-xs text-indigo-400 hover:underline">
                Go to Knowledge Base
              </Link>
            </div>
          ) : nodes.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-center p-6">
              <Search className="w-8 h-8 text-neutral-600" />
              <p className="text-sm text-neutral-300">No entities match these filters.</p>
            </div>
          ) : view === 'graph' ? (
            <>
              <GraphErrorBoundary key={dimension}>
                {dimension === '3d' ? (
                  <Suspense
                    fallback={
                      <div className="absolute inset-0 flex items-center justify-center gap-2 text-xs text-neutral-400">
                        <Loader2 className="w-4 h-4 animate-spin" /> Loading 3D engine…
                      </div>
                    }
                  >
                    <GraphCanvas3D ref={canvasRef} {...canvasProps} />
                  </Suspense>
                ) : (
                  <GraphCanvas ref={canvasRef} {...canvasProps} />
                )}
              </GraphErrorBoundary>
              {/* Canvas toolbar */}
              <div className="absolute right-3 top-3 z-10 flex flex-col items-end gap-2">
                <div className="flex rounded-lg bg-[#151924]/90 border border-white/[0.08] backdrop-blur p-0.5" role="group" aria-label="Dimension">
                  {(
                    [
                      { key: '2d', label: '2D', icon: Square },
                      { key: '3d', label: '3D', icon: Box },
                    ] as const
                  ).map(({ key, label, icon: Icon }) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => changeDimension(key)}
                      aria-pressed={dimension === key}
                      className={clsx(
                        'flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold transition-colors',
                        dimension === key ? 'bg-indigo-600 text-white' : 'text-neutral-400 hover:text-white'
                      )}
                    >
                      <Icon className="w-3 h-3" /> {label}
                    </button>
                  ))}
                </div>
                <div className="flex flex-col rounded-lg bg-[#151924]/90 border border-white/[0.08] backdrop-blur overflow-hidden">
                  {[
                    { label: 'Zoom in', icon: Plus, run: () => canvasRef.current?.zoomBy(1.4) },
                    { label: 'Zoom out', icon: Minus, run: () => canvasRef.current?.zoomBy(1 / 1.4) },
                    { label: 'Fit to screen', icon: ScanSearch, run: () => canvasRef.current?.fit() },
                    { label: 'Physics', icon: SlidersHorizontal, run: () => setPhysicsOpen((v) => !v), active: physicsOpen },
                  ].map(({ label, icon: Icon, run, active }) => (
                    <button
                      key={label}
                      type="button"
                      onClick={run}
                      aria-label={label}
                      aria-pressed={active}
                      title={label}
                      className={clsx(
                        'p-2 hover:bg-white/[0.06] border-b border-white/[0.06] last:border-b-0',
                        active ? 'text-indigo-300 bg-indigo-500/10' : 'text-neutral-300 hover:text-white'
                      )}
                    >
                      <Icon className="w-4 h-4" />
                    </button>
                  ))}
                </div>
                <AnimatePresence>
                  {physicsOpen && (
                    <PhysicsPanel
                      physics={physics}
                      limits={PHYSICS_LIMITS}
                      layout={layout}
                      frozen={frozen}
                      onChange={setPhysics}
                      onFrozenChange={setFrozen}
                      onRelayout={() => canvasRef.current?.relayout()}
                      onReset={() => {
                        setPhysics(DEFAULT_PHYSICS);
                        setFrozen(false);
                        canvasRef.current?.relayout();
                      }}
                      onClose={() => setPhysicsOpen(false)}
                    />
                  )}
                </AnimatePresence>
              </div>
              <GraphAskBar
                running={ask.state.status === 'running'}
                suggestions={suggestions}
                onAsk={(q, mode) => {
                  selectNode(null);
                  ask.ask(q, mode);
                }}
                onStop={ask.stop}
              />
              <div className="absolute left-3 bottom-[62px] max-w-[calc(100%-230px)] text-[10px] text-neutral-500 pointer-events-none hidden lg:flex items-center gap-1.5">
                <Expand className="w-3 h-3 shrink-0" />
                <span className="truncate">
                {dimension === '3d'
                  ? 'Drag to orbit · right-drag to pan · scroll to zoom · click a node to fly to it · right-click to focus · Esc to step back'
                  : 'Scroll to zoom · drag background to pan · drag a node to pin it · right-click to focus · Esc to step back'}
                </span>
              </div>
            </>
          ) : (
            <div className="h-full overflow-auto">
              <table className="w-full text-xs">
                <caption className="sr-only">Knowledge graph entities sorted by number of connections</caption>
                <thead className="sticky top-0 bg-[#12151E] text-[10px] uppercase tracking-wider text-neutral-500 font-mono">
                  <tr>
                    <th scope="col" className="text-left px-4 py-2">Entity</th>
                    <th scope="col" className="text-left px-4 py-2">Type</th>
                    <th scope="col" className="text-right px-4 py-2">Connections</th>
                    <th scope="col" className="text-right px-4 py-2">Chunks</th>
                    <th scope="col" className="text-right px-4 py-2">Documents</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedNodes.map((n) => (
                    <tr
                      key={n.id}
                      onClick={() => selectNode(n.id)}
                      className={clsx(
                        'border-t border-white/[0.04] cursor-pointer transition-colors',
                        selectedId === n.id ? 'bg-indigo-500/10' : 'hover:bg-white/[0.03]'
                      )}
                    >
                      <td className="px-4 py-2 text-white">
                        <span className="flex items-center gap-2">
                          <ShapeGlyph type={n.entity_type} size={11} />
                          {n.name}
                        </span>
                      </td>
                      <td className="px-4 py-2 text-neutral-400">{typeMeta(n.entity_type).label}</td>
                      <td className="px-4 py-2 text-right font-mono text-neutral-200">{n.degree}</td>
                      <td className="px-4 py-2 text-right font-mono text-neutral-400">{n.chunk_count}</td>
                      <td className="px-4 py-2 text-right font-mono text-neutral-400">{n.document_ids.length}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {data && nodes.length > 0 && (
            <div className="absolute right-3 bottom-[62px] text-[10px] font-mono text-neutral-400 bg-[#151924]/80 border border-white/[0.06] rounded-md px-2 py-1 backdrop-blur">
              {nodes.length} of {data.total_nodes} nodes · {edges.length} edges
              {data.truncated && <span className="text-neutral-500"> · top {limit} by connections</span>}
            </div>
          )}
        </section>

        {/* Inspector */}
        <AnimatePresence mode="wait">
          {inspectorOpen ? (
            <motion.div
              key="inspector"
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: 320, opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 300, damping: 32 }}
              className="shrink-0 rounded-xl bg-[#12151E] border border-white/[0.06] overflow-hidden"
            >
              <div className="w-80 h-full">
                <AnimatePresence mode="wait">
                  {selectedId ? (
                    <EntityInspector
                      key={selectedId}
                      entityId={selectedId}
                      onClose={() => selectNode(null)}
                      onSelect={selectOrFocus}
                      onFocus={focusOn}
                      focusedId={focusId}
                    />
                  ) : selectedEdge ? (
                    <RelationInspector
                      key={selectedEdge.id}
                      edge={selectedEdge}
                      nodes={nodeMap}
                      onClose={() => setSelectedEdge(null)}
                      onSelect={selectOrFocus}
                    />
                  ) : null}
                </AnimatePresence>
              </div>
            </motion.div>
          ) : asking ? (
            <motion.div
              key="trace"
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: 368, opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 300, damping: 32 }}
              className="shrink-0 rounded-xl bg-[#12151E] border border-white/[0.06] overflow-hidden"
            >
              <div className="w-[368px] h-full">
                <GraphTracePanel
                  state={ask.state}
                  onSelectEntity={selectOrFocus}
                  onSpotlight={setSpotlightIds}
                  onReplay={ask.replay}
                  onClear={ask.clear}
                />
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </div>
  );
};
