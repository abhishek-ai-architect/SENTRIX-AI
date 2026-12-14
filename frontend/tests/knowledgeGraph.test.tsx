import React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

// The force-graph renderers need canvas/WebGL, which jsdom lacks. Both are replaced by a stub that
// records the props and exposes the imperative API the canvases call, so the tests can drive
// clicks/hover and assert on forces, data and camera calls.
const fg = vi.hoisted(() => {
  const calls: { method: string; args: unknown[] }[] = [];
  const forces = new Map<string, unknown>();
  const chain = (name: string) => {
    const f: any = () => {};
    for (const m of ['strength', 'distance', 'distanceMax', 'iterations', 'radius']) {
      f[m] = (...args: unknown[]) => {
        calls.push({ method: `${name}.${m}`, args });
        return f;
      };
    }
    return f;
  };
  forces.set('charge', chain('charge'));
  forces.set('link', chain('link'));
  const api = {
    d3Force: (name: string, fn?: unknown) => {
      if (fn !== undefined) {
        calls.push({ method: 'd3Force.set', args: [name] });
        forces.set(name, fn);
        return api;
      }
      return forces.get(name);
    },
    d3ReheatSimulation: () => calls.push({ method: 'reheat', args: [] }),
    zoomToFit: (...args: unknown[]) => calls.push({ method: 'zoomToFit', args }),
    zoom: (...args: unknown[]) => (args.length ? calls.push({ method: 'zoom', args }) : 1),
    centerAt: (...args: unknown[]) => calls.push({ method: 'centerAt', args }),
    cameraPosition: (...args: unknown[]) => calls.push({ method: 'cameraPosition', args }),
    camera: () => ({ position: { clone: () => ({ sub: () => ({ divideScalar: () => ({}) }) }) } }),
    controls: () => ({}),
    renderer: () => ({ domElement: { toDataURL: () => 'data:image/png;base64,3d' } }),
  };
  return { calls, api, props: { current: null as any } };
});

function makeStub(testId: string) {
  return React.forwardRef<unknown, any>((props, ref) => {
    React.useImperativeHandle(ref, () => fg.api);
    fg.props.current = props;
    return (
      <div
        data-testid={testId}
        data-nodes={props.graphData.nodes.length}
        data-links={props.graphData.links.length}
      />
    );
  });
}
vi.mock('react-force-graph-2d', () => ({ default: makeStub('force-graph-2d') }));
vi.mock('react-force-graph-3d', () => ({ default: makeStub('force-graph-3d') }));
vi.mock('three-spritetext', () => ({
  default: class {
    visible = true;
    position = { set: () => {} };
    material = { dispose: () => {} };
    constructor(public text: string) {}
  },
}));

import { api } from '../src/services/api/apiClient';
import { GraphErrorBoundary } from '../src/features/knowledge/graph/GraphErrorBoundary';
import { KnowledgeGraphPage } from '../src/features/knowledge/graph/KnowledgeGraphPage';
import {
  ENTITY_TYPES,
  GROUPS,
  legendEntries,
  nodeRadius,
  relationLabel,
  shortLabel,
  typeColor,
  typeMeta,
} from '../src/features/knowledge/graph/graphEncoding';
import { buildSimData, computeHighlight, labelBudget, linkIsHot } from '../src/features/knowledge/graph/graphModel';
import { circularPositions, groupAnchor } from '../src/features/knowledge/graph/graphPhysics';
import type { GraphEntityDetail, GraphExplorerData } from '../src/types';

beforeAll(() => {
  // The canvases size themselves from their container.
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 900 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 });
});

const graph: GraphExplorerData = {
  nodes: [
    { id: 'e1', name: 'LockBit', entity_type: 'MALWARE', description: 'Ransomware family', degree: 3, chunk_count: 2, document_ids: ['d1'], matched: false },
    { id: 'e2', name: 'T1486', entity_type: 'TECHNIQUE', description: 'Data encrypted for impact', degree: 2, chunk_count: 1, document_ids: ['d1'], matched: false },
    { id: 'e3', name: 'Offline backups', entity_type: 'MITIGATION', description: 'Keep backups offline', degree: 1, chunk_count: 1, document_ids: ['d1'], matched: false },
  ],
  edges: [
    { id: 'r1', source: 'e1', target: 'e2', keywords: 'uses', description: 'LockBit uses T1486', weight: 2 },
    { id: 'r2', source: 'e2', target: 'e3', keywords: 'mitigated by', description: 'Backups mitigate T1486', weight: 1 },
  ],
  total_nodes: 3,
  total_edges: 2,
  truncated: false,
  type_counts: { MALWARE: 1, TECHNIQUE: 1, MITIGATION: 1 },
  documents: [{ id: 'd1', title: 'Ransomware playbook', category: 'PLAYBOOK' }],
  index_version: 'v1',
  embedding_model: 'granite',
};

const detail: GraphEntityDetail = {
  id: 'e1',
  name: 'LockBit',
  entity_type: 'MALWARE',
  description: 'Ransomware family',
  degree: 3,
  neighbours: [
    { relation_id: 'r1', entity_id: 'e2', name: 'T1486', entity_type: 'TECHNIQUE', keywords: 'uses', description: 'LockBit uses T1486', weight: 2 },
  ],
  chunks: [{ chunk_id: 'c1', document_id: 'd1', title: 'Ransomware playbook', heading: null, excerpt: 'LockBit encrypts files' }],
  documents: [{ id: 'd1', title: 'Ransomware playbook', category: 'PLAYBOOK' }],
};

function renderPage(path = '/knowledge/graph') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <KnowledgeGraphPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  fg.calls.length = 0;
  localStorage.clear();
});

describe('graph encoding & model', () => {
  it('maps every entity type to one of three validated group colours', () => {
    const colours = new Set(Object.values(GROUPS).map((g) => g.color));
    expect(colours.size).toBe(3);
    for (const type of Object.keys(ENTITY_TYPES)) expect(colours.has(typeColor(type))).toBe(true);
  });

  it('gives types within a group distinct shapes', () => {
    for (const entry of legendEntries()) {
      const shapes = entry.types.map((t) => t.shape);
      expect(new Set(shapes).size).toBe(shapes.length);
    }
  });

  it('sizes nodes by degree, shortens labels and builds relation captions', () => {
    expect(nodeRadius(0)).toBe(5);
    expect(nodeRadius(4)).toBe(9.8);
    expect(nodeRadius(10_000)).toBe(18);
    expect(typeMeta('CUSTOM_THING').label).toBe('custom thing');
    expect(shortLabel('a   b')).toBe('a b');
    expect(shortLabel('x'.repeat(40))).toHaveLength(28);
    expect(relationLabel('communicates with')).toBe('COMMUNICATES_WITH');
    expect(relationLabel('uses, prevents, attributed to')).toBe('USES');
    expect(relationLabel('')).toBe('RELATED_TO');
  });

  it('keeps positions and pins of surviving nodes across data changes', () => {
    const pinned = new Set(['e1', 'gone']);
    const first = buildSimData(graph.nodes, graph.edges, { nodes: [], links: [] }, pinned);
    expect(first.nodes.find((n) => n.id === 'e1')!.rank).toBe(0);
    expect(first.nodes.find((n) => n.id === 'e2')!.neighbours).toEqual(new Set(['e1', 'e3']));
    expect(pinned.has('gone')).toBe(false); // pins of removed nodes are dropped
    Object.assign(first.nodes[0], { x: 10, y: 20, z: 5 });
    const second = buildSimData(graph.nodes.slice(0, 2), graph.edges, first, pinned);
    expect(second.nodes[0]).toMatchObject({ x: 10, y: 20, fx: 10, fy: 20, fz: 5 });
    expect(second.links).toHaveLength(1); // the edge to the filtered-out node is dropped
  });

  it('highlights hovered/selected neighbourhoods and their edges', () => {
    const data = buildSimData(graph.nodes, graph.edges, { nodes: [], links: [] }, new Set());
    const byId = new Map(data.nodes.map((n) => [n.id, n]));
    const h = computeHighlight(byId, null, null, 'e1')!;
    expect(h.nodes).toEqual(new Set(['e1', 'e2']));
    expect(linkIsHot(h, data.links[0])).toBe(true);
    expect(linkIsHot(h, data.links[1])).toBe(false);
    // hover beats selection
    expect(computeHighlight(byId, 'e3', null, 'e1')!.nodes).toEqual(new Set(['e3', 'e2']));
    expect(computeHighlight(byId, null, null, null)).toBeNull();
    expect(labelBudget(100, 1)).toBe(12);
    expect(labelBudget(100, 2)).toBe(45);
    expect(labelBudget(100, 3)).toBe(100);
  });

  it('places groups in separate sectors and circular nodes on one ring', () => {
    const a = groupAnchor('adversary', 50);
    const e = groupAnchor('exposure', 50);
    expect(Math.hypot(a.x - e.x, a.y - e.y)).toBeGreaterThan(100);
    const data = buildSimData(graph.nodes, graph.edges, { nodes: [], links: [] }, new Set());
    const ring = circularPositions(data.nodes, ['adversary', 'exposure', 'defense']);
    const radii = [...ring.values()].map((p) => Math.hypot(p.x, p.y));
    expect(Math.max(...radii) - Math.min(...radii)).toBeLessThan(1e-6);
  });
});

describe('KnowledgeGraphPage', () => {
  it('renders the 2D graph, counts and legend from the explorer API', async () => {
    const explore = vi.spyOn(api, 'exploreKnowledgeGraph').mockResolvedValue(graph);
    renderPage('/knowledge/graph?doc=d1');
    expect(await screen.findByText(/3 of 3 nodes · 2 edges/)).toBeInTheDocument();
    const canvas = await screen.findByTestId('force-graph-2d');
    expect(canvas).toHaveAttribute('data-nodes', '3');
    expect(canvas).toHaveAttribute('data-links', '2');
    expect(explore).toHaveBeenCalledWith(expect.objectContaining({ documentId: 'd1', limit: 100, depth: 1 }));
    expect(screen.getByText('Adversary & attack')).toBeInTheDocument();
    // physics forces were configured: repulsion, link length, collision, centring
    await waitFor(() => expect(fg.calls.some((c) => c.method === 'charge.strength')).toBe(true));
    expect(fg.calls.filter((c) => c.method === 'd3Force.set').map((c) => c.args[0])).toEqual(
      expect.arrayContaining(['collide', 'x', 'y'])
    );
  });

  it('switches to the table view and opens the inspector on row click', async () => {
    vi.spyOn(api, 'exploreKnowledgeGraph').mockResolvedValue(graph);
    vi.spyOn(api, 'getGraphEntity').mockResolvedValue(detail);
    renderPage();
    await screen.findByText(/3 of 3 nodes/);
    fireEvent.click(screen.getByRole('tab', { name: /Table/ }));
    fireEvent.click((await screen.findByRole('cell', { name: /LockBit/ })).closest('tr')!);
    expect(await screen.findByText(/Relationships \(1\)/)).toBeInTheDocument();
    expect(screen.getByText(/encrypts files/)).toBeInTheDocument();
    expect(screen.getByText('LockBit', { selector: 'mark' })).toBeInTheDocument();
  });

  it('selects a node from the canvas, zooms to it, and "Show all nodes" clears everything', async () => {
    const explore = vi.spyOn(api, 'exploreKnowledgeGraph').mockResolvedValue(graph);
    vi.spyOn(api, 'getGraphEntity').mockResolvedValue(detail);
    renderPage('/knowledge/graph?doc=d1');
    await screen.findByTestId('force-graph-2d');
    // the stub runs no simulation: give the nodes positions as the engine would
    fg.props.current.graphData.nodes.forEach((n: any, i: number) => Object.assign(n, { x: i * 10, y: i * 5 }));
    act(() => fg.props.current.onNodeClick({ id: 'e1' }));
    expect(await screen.findByText(/Relationships \(1\)/)).toBeInTheDocument();
    await waitFor(() => expect(fg.calls.some((c) => c.method === 'zoomToFit' && typeof c.args[2] === 'function')).toBe(true));
    fireEvent.click(screen.getByText('Focus on its neighbourhood'));
    await waitFor(() => expect(explore).toHaveBeenLastCalledWith(expect.objectContaining({ focus: 'e1' })));
    fireEvent.click(screen.getByRole('button', { name: /Show all nodes/ }));
    await waitFor(() =>
      expect(explore).toHaveBeenLastCalledWith(expect.objectContaining({ documentId: undefined, focus: undefined }))
    );
    await waitFor(() => expect(screen.queryByText(/Relationships \(1\)/)).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Show all nodes/ })).not.toBeInTheDocument();
  });

  it('Esc steps back from selection, then focus', async () => {
    const explore = vi.spyOn(api, 'exploreKnowledgeGraph').mockResolvedValue(graph);
    vi.spyOn(api, 'getGraphEntity').mockResolvedValue(detail);
    renderPage('/knowledge/graph?focus=e1');
    await screen.findByTestId('force-graph-2d');
    expect(await screen.findByText(/Relationships \(1\)/)).toBeInTheDocument(); // focus opens the inspector
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByText(/Relationships \(1\)/)).not.toBeInTheDocument());
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(explore).toHaveBeenLastCalledWith(expect.objectContaining({ focus: undefined })));
  });

  it('right-click focuses a neighbourhood; hop toggle requests depth 2', async () => {
    const explore = vi.spyOn(api, 'exploreKnowledgeGraph').mockResolvedValue(graph);
    vi.spyOn(api, 'getGraphEntity').mockResolvedValue(detail);
    renderPage();
    await screen.findByTestId('force-graph-2d');
    act(() => fg.props.current.onNodeRightClick({ id: 'e2' }));
    await waitFor(() => expect(explore).toHaveBeenLastCalledWith(expect.objectContaining({ focus: 'e2', depth: 1 })));
    fireEvent.click(await screen.findByRole('button', { name: '2-hop' }));
    await waitFor(() => expect(explore).toHaveBeenLastCalledWith(expect.objectContaining({ focus: 'e2', depth: 2 })));
  });

  it('filters: type toggle, group solo, search, document and node cap all reach the API', async () => {
    const explore = vi.spyOn(api, 'exploreKnowledgeGraph').mockResolvedValue(graph);
    renderPage();
    await screen.findByText(/3 of 3 nodes/);
    fireEvent.click(screen.getByRole('button', { name: /^Malware/ }));
    await waitFor(() => {
      const last = explore.mock.calls.at(-1)![0];
      expect(last.types).not.toContain('MALWARE');
      expect(last.types).toContain('TECHNIQUE');
    });
    fireEvent.click(screen.getByTitle('Show only Defense & context'));
    await waitFor(() => {
      const last = explore.mock.calls.at(-1)![0];
      expect(last.types).toContain('MITIGATION');
      expect(last.types).not.toContain('TECHNIQUE');
    });
    fireEvent.change(screen.getByLabelText('Search entities'), { target: { value: 'lock' } });
    await waitFor(() => expect(explore).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'lock' })));
    fireEvent.change(screen.getByLabelText('Document'), { target: { value: 'd1' } });
    await waitFor(() => expect(explore).toHaveBeenLastCalledWith(expect.objectContaining({ documentId: 'd1' })));
    fireEvent.change(screen.getByLabelText(/Max nodes/), { target: { value: '250' } });
    await waitFor(() => expect(explore).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 250 })));
  });

  it('physics panel sliders, freeze and layouts drive the simulation', async () => {
    vi.spyOn(api, 'exploreKnowledgeGraph').mockResolvedValue(graph);
    renderPage();
    await screen.findByTestId('force-graph-2d');
    fireEvent.click(screen.getByRole('button', { name: 'Physics' }));
    fireEvent.change(screen.getByLabelText('Repulsion'), { target: { value: '300' } });
    await waitFor(() =>
      expect(fg.calls.some((c) => c.method === 'charge.strength' && c.args[0] === -300)).toBe(true)
    );
    fireEvent.click(screen.getByRole('button', { name: 'Freeze' }));
    expect(screen.getByRole('button', { name: 'Unfreeze' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Clustered' }));
    expect(screen.getByRole('button', { name: 'Clustered' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Centre pull')).toBeDisabled(); // clustered uses group anchors
    fireEvent.click(screen.getByRole('button', { name: 'Circular' }));
    await waitFor(() => {
      const nodes = fg.props.current.graphData.nodes;
      expect(nodes.every((n: any) => Number.isFinite(n.fx) && Number.isFinite(n.fy))).toBe(true);
    });
  });

  it('switches to the lazily loaded 3D view and remembers the choice', async () => {
    vi.spyOn(api, 'exploreKnowledgeGraph').mockResolvedValue(graph);
    renderPage();
    await screen.findByTestId('force-graph-2d');
    fireEvent.click(screen.getByRole('button', { name: /3D/ }));
    const canvas = await screen.findByTestId('force-graph-3d');
    expect(canvas).toHaveAttribute('data-nodes', '3');
    expect(localStorage.getItem('sentrix_graph_dimension')).toBe('3d');
    act(() => fg.props.current.onNodeClick({ id: 'e1' }));
    expect(await screen.findByLabelText('Entity details')).toBeInTheDocument();
  });

  it('shows an empty state when nothing has been trained', async () => {
    vi.spyOn(api, 'exploreKnowledgeGraph').mockResolvedValue({
      ...graph, nodes: [], edges: [], total_nodes: 0, total_edges: 0, type_counts: {}, documents: [],
    });
    renderPage();
    expect(await screen.findByText('No trained knowledge yet')).toBeInTheDocument();
  });
});

describe('graph canvas resilience', () => {
  it('contains a canvas crash to the canvas area with a reload action', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let fail = true;
    const Boom = () => {
      if (fail) throw new Error('chart exploded');
      return <div>graph ok</div>;
    };
    render(
      <GraphErrorBoundary>
        <Boom />
      </GraphErrorBoundary>
    );
    expect(screen.getByRole('alert')).toHaveTextContent('chart exploded');
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: /Reload graph/ }));
    expect(screen.getByText('graph ok')).toBeInTheDocument();
    spy.mockRestore();
  });
});

/* ------------------------------------------------------------------ */
/* Ask the graph: live retrieval trace                                 */
/* ------------------------------------------------------------------ */

import { askPace } from '../src/features/knowledge/graph/useGraphAsk';
import type { GraphAskEvent } from '../src/types';

const askEvents: GraphAskEvent[] = [
  { type: 'start', query: 'How does LockBit encrypt?', mode: 'mix', model: 'sentrix-heuristic-v1', index_version: 'v1', embedding_model: 'granite' },
  { type: 'keywords', low_level: ['LockBit'], high_level: ['encryption'], retrieval_ms: 9.5 },
  { type: 'entities', items: [
    { id: 'e1', name: 'LockBit', type: 'MALWARE', score: 1, match: 'exact', degree: 3 },
    { id: 'e4', name: 'Shadow copies', type: 'CONCEPT', score: 0.4, match: 'relation', degree: 1 },
  ] },
  { type: 'relations', items: [
    { id: 'r1', src_id: 'e1', tgt_id: 'e2', src: 'LockBit', tgt: 'T1486', keywords: 'uses', score: 0.9, via: 'neighbour', from_entity_id: 'e1' },
    { id: 'r9', src_id: 'e1', tgt_id: 'e4', src: 'LockBit', tgt: 'Shadow copies', keywords: 'deletes', score: 0.5, via: 'semantic', from_entity_id: null },
  ] },
  { type: 'subgraph',
    nodes: [
      graph.nodes[0],
      graph.nodes[1],
      { id: 'e4', name: 'Shadow copies', entity_type: 'CONCEPT', description: 'VSS', degree: 1, chunk_count: 1, document_ids: ['d1'], matched: false },
    ],
    edges: [graph.edges[0], { id: 'r9', source: 'e1', target: 'e4', keywords: 'deletes', description: 'LockBit deletes shadow copies', weight: 1 }],
  },
  { type: 'chunks', items: [
    { n: 1, chunk_id: 'c1', document_id: 'd1', title: 'Ransomware playbook', heading: 'Impact', score: 0.033, retrieval: 'mix', entity_ids: ['e1'], excerpt: 'LockBit encrypts files with AES.' },
  ] },
  { type: 'answer_start', model: 'sentrix-heuristic-v1' },
  { type: 'answer_delta', text: '**LockBit** encrypts files using T1486 [1].' },
  { type: 'answer_done', model: 'sentrix-heuristic-v1', fallback: true, citations: [{ n: 1, document_id: 'd1', title: 'Ransomware playbook', chunk_id: 'c1' }] },
  { type: 'done', retrieval_ms: 9.5, total_ms: 40 },
];

describe('ask the graph', () => {
  beforeAll(() => {
    askPace.factor = 0;
  });

  it('parses an NDJSON stream split across network chunks', async () => {
    const body = askEvents.map((e) => JSON.stringify(e)).join('\n') + '\n';
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < body.length; i += 37) controller.enqueue(encoder.encode(body.slice(i, i + 37)));
        controller.close();
      },
    });
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(stream, { status: 200 }));
    const seen: GraphAskEvent[] = [];
    await api.askKnowledgeGraph('How does LockBit encrypt?', 'mix', (e) => seen.push(e));
    expect(seen.map((e) => e.type)).toEqual(askEvents.map((e) => e.type));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/knowledge/graph/ask');
    expect(JSON.parse(init.body as string)).toEqual({ query: 'How does LockBit encrypt?', mode: 'mix' });
  });

  async function askOnPage(events = askEvents) {
    vi.spyOn(api, 'exploreKnowledgeGraph').mockResolvedValue(graph);
    vi.spyOn(api, 'getGraphEntity').mockResolvedValue(detail);
    const askSpy = vi.spyOn(api, 'askKnowledgeGraph').mockImplementation(async (_q, _m, onEvent) => {
      events.forEach(onEvent);
    });
    renderPage();
    await screen.findByTestId('force-graph-2d');
    fireEvent.change(screen.getByLabelText('Ask the knowledge graph'), { target: { value: 'How does LockBit encrypt?' } });
    fireEvent.change(screen.getByLabelText('Retrieval mode'), { target: { value: 'local' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    return askSpy;
  }

  it('lights up the retrieved path on the canvas and streams a linked answer', async () => {
    const askSpy = await askOnPage();
    expect(askSpy).toHaveBeenCalledWith('How does LockBit encrypt?', 'local', expect.any(Function), expect.any(AbortSignal));

    // Every step completes and the answer links entities and citations back to the graph.
    await waitFor(() => expect(document.querySelector('[data-step="answer"]')?.getAttribute('data-status')).toBe('done'));
    const answer = screen.getByRole('region', { name: 'Answer' });
    expect(answer).toHaveTextContent('LockBit encrypts files using T1486');
    expect(screen.getByText('offline engine')).toBeInTheDocument();
    expect(screen.getAllByText('Ransomware playbook').length).toBeGreaterThan(0);

    // The subgraph entity outside the view (e4) is merged in; traversed links carry particles.
    const props = fg.props.current;
    expect(props.graphData.nodes).toHaveLength(4);
    const link = (id: string) => props.graphData.links.find((l: any) => l.id === id);
    expect(props.linkDirectionalParticles(link('r1'))).toBe(3); // path (gold)
    expect(props.linkDirectionalParticles(link('r9'))).toBe(2); // theme (cyan)
    expect(props.linkDirectionalParticles(link('r2'))).toBe(0); // not retrieved
    expect(props.linkDirectionalParticleColor(link('r9'))).toBe('#38BDF8');
    expect(props.autoPauseRedraw).toBe(false);
    // The camera frames the retrieved subgraph.
    await waitFor(() =>
      expect(fg.calls.some((c) => c.method === 'zoomToFit' && typeof c.args[2] === 'function')).toBe(true)
    );

    // Clicking a cited source expands it; clicking an entity name opens the inspector.
    fireEvent.click(screen.getByRole('button', { name: 'Source 1' }));
    expect(screen.getByText('LockBit encrypts files with AES.').closest('button')).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(within(answer).getByRole('button', { name: 'LockBit' }));
    expect(await screen.findByText('Ransomware family')).toBeInTheDocument();
  });

  it('replays the recorded trace without a new request, and Clear restores the graph', async () => {
    const askSpy = await askOnPage();
    await waitFor(() => expect(document.querySelector('[data-step="answer"]')?.getAttribute('data-status')).toBe('done'));
    fireEvent.click(screen.getByRole('button', { name: /Replay/ }));
    await waitFor(() => expect(document.querySelector('[data-step="answer"]')?.getAttribute('data-status')).toBe('done'));
    expect(screen.getByRole('region', { name: 'Answer' })).toHaveTextContent('LockBit encrypts files');
    expect(askSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Clear query' }));
    await waitFor(() => expect(fg.props.current.graphData.nodes).toHaveLength(3));
    expect(fg.props.current.autoPauseRedraw).toBe(true);
    await waitFor(() => expect(screen.queryByLabelText('Agent trace')).not.toBeInTheDocument());
  });

  it('Esc clears the query trace', async () => {
    await askOnPage();
    await screen.findByLabelText('Agent trace');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByLabelText('Agent trace')).not.toBeInTheDocument());
  });

  it('reports a server error in the trace panel', async () => {
    await askOnPage([askEvents[0], { type: 'error', message: 'Graph query failed: RuntimeError' }]);
    expect(await screen.findByRole('alert')).toHaveTextContent('Graph query failed: RuntimeError');
  });

  it('shows reasoning progress while a reasoning model thinks', async () => {
    const thinking: GraphAskEvent[] = [
      ...askEvents.slice(0, 7),
      { type: 'answer_thinking', chars: 800 },
    ];
    await askOnPage(thinking);
    expect(await screen.findByTestId('answer-pending')).toHaveTextContent('Model is reasoning over the retrieved context… (~200 tokens)');
  });

  it('3D view built after a trace still shows it (objects are styled when created)', async () => {
    await askOnPage();
    await waitFor(() => expect(document.querySelector('[data-step="answer"]')?.getAttribute('data-status')).toBe('done'));
    fireEvent.click(screen.getByRole('button', { name: '3D' }));
    await screen.findByTestId('force-graph-3d');
    const props = fg.props.current;
    const build = (id: string) => {
      const node = props.graphData.nodes.find((n: any) => n.id === id);
      const group = props.nodeThreeObject(node);
      const [halo, sphere] = group.children;
      return { halo, sphere };
    };
    expect(build('e1').halo.visible).toBe(true); // matched entity: gold halo
    expect(build('e1').sphere.material.opacity).toBeCloseTo(0.95);
    const outside = build('e3'); // not retrieved: dimmed, no halo
    expect(outside.halo.visible).toBe(false);
    expect(outside.sphere.material.opacity).toBeCloseTo(0.07);
    const link = props.graphData.links.find((l: any) => l.id === 'r1');
    expect(props.linkDirectionalParticles(link)).toBe(4);
  });

  it('explains why the offline engine answered', async () => {
    const failed: GraphAskEvent[] = [
      ...askEvents.slice(0, 7),
      { type: 'answer_delta', text: 'Offline answer.' },
      { type: 'answer_done', model: 'sentrix-heuristic-v1', fallback: true, fallback_reason: 'openrouter/x rate-limited the request (free models are throttled)', citations: [] },
      { type: 'done', retrieval_ms: 9, total_ms: 3000 },
    ];
    await askOnPage(failed);
    expect(await screen.findByRole('status')).toHaveTextContent('The AI model did not answer: openrouter/x rate-limited the request');
  });
});
