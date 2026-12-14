import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/services/api/apiClient';
import type {
  GraphAskChunk,
  GraphAskCitation,
  GraphAskEntity,
  GraphAskEvent,
  GraphAskRelation,
  GraphEdge,
  GraphNode,
  RetrievalMode,
} from '@/types';
import type { ActivatedLink, ActivatedNode, GraphActivation } from './graphModel';

/**
 * Pacing of the trace replay (ms). Retrieval itself takes ~10 ms, so the stream is replayed on a
 * timeline slow enough to follow. Tests set `factor` to 0.
 */
export const askPace = {
  factor: 1,
  keywords: 350,
  seed: 240,
  path: 150,
  theme: 120,
  chunk: 110,
  typing: 22,
};

export type TraceStepKey = 'keywords' | 'entities' | 'relations' | 'evidence' | 'answer';
export type TraceStepStatus = 'pending' | 'active' | 'done';

export const TRACE_STEPS: { key: TraceStepKey; label: string; detail: string }[] = [
  { key: 'keywords', label: 'Extract keywords', detail: 'Identifiers and themes in the question' },
  { key: 'entities', label: 'Match entities', detail: 'Exact identifiers + embedding similarity' },
  { key: 'relations', label: 'Traverse relationships', detail: 'Expand matched entities, match themes' },
  { key: 'evidence', label: 'Collect evidence', detail: 'Rank source chunks (RRF fusion)' },
  { key: 'answer', label: 'Generate answer', detail: 'Grounded in the retrieved context' },
];

export interface AskState {
  status: 'idle' | 'running' | 'done' | 'error';
  query: string;
  mode: RetrievalMode;
  model: string;
  embeddingModel: string;
  steps: Record<TraceStepKey, TraceStepStatus>;
  lowLevel: string[];
  highLevel: string[];
  /** Revealed so far, in the order the agent reached them. */
  entities: GraphAskEntity[];
  relations: GraphAskRelation[];
  chunks: GraphAskChunk[];
  answer: string;
  /** Characters of model reasoning so far (reasoning models think before answering). */
  thinkingChars: number;
  answerModel: string;
  fallback: boolean;
  /** Why the offline engine answered (model inactive, failed, or skipped by the breaker). */
  fallbackReason: string | null;
  /** Set while a transient model failure is being retried. */
  retrying: string | null;
  citations: GraphAskCitation[];
  retrievalMs: number | null;
  totalMs: number | null;
  error: string | null;
  /** Retrieved subgraph merged into the canvas. */
  subgraph: { nodes: GraphNode[]; edges: GraphEdge[] } | null;
  activeNodes: Map<string, ActivatedNode>;
  activeLinks: Map<string, ActivatedLink>;
  fitKey: number;
}

const idleSteps = (): Record<TraceStepKey, TraceStepStatus> => ({
  keywords: 'pending',
  entities: 'pending',
  relations: 'pending',
  evidence: 'pending',
  answer: 'pending',
});

const initialState = (): AskState => ({
  status: 'idle',
  query: '',
  mode: 'mix',
  model: '',
  embeddingModel: '',
  steps: idleSteps(),
  lowLevel: [],
  highLevel: [],
  entities: [],
  relations: [],
  chunks: [],
  answer: '',
  thinkingChars: 0,
  answerModel: '',
  fallback: false,
  fallbackReason: null,
  retrying: null,
  citations: [],
  retrievalMs: null,
  totalMs: null,
  error: null,
  subgraph: null,
  activeNodes: new Map(),
  activeLinks: new Map(),
  fitKey: 0,
});

type Update = (s: AskState) => AskState;
interface Action {
  delay: number;
  apply: Update;
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const step = (s: AskState, key: TraceStepKey, status: TraceStepStatus): AskState => ({
  ...s,
  steps: { ...s.steps, [key]: status },
});
const withNode = (s: AskState, id: string, kind: ActivatedNode['kind']): AskState => {
  const prev = s.activeNodes.get(id);
  if (prev && (prev.kind === 'seed' || kind === 'reached')) return s;
  const activeNodes = new Map(s.activeNodes);
  activeNodes.set(id, { kind, at: prev?.at ?? now() });
  return { ...s, activeNodes };
};

/** Split long text into small word groups so a one-shot answer still "types" in. */
function typingPieces(text: string): string[] {
  if (text.length <= 60) return [text];
  const parts = text.match(/\S+\s*/g) ?? [text];
  const pieces: string[] = [];
  for (let i = 0; i < parts.length; i += 3) pieces.push(parts.slice(i, i + 3).join(''));
  const lead = text.match(/^\s+/)?.[0] ?? '';
  if (lead) pieces[0] = lead + pieces[0];
  return pieces;
}

/**
 * Runs one "ask the graph" query: streams the server trace and replays it as a timeline of
 * reveal steps that drive the canvas activation and the trace panel.
 */
export function useGraphAsk() {
  const [state, setState] = useState<AskState>(initialState);
  const [spotlight, setSpotlight] = useState<Set<string>>(new Set());
  const queue = useRef<Action[]>([]);
  const timer = useRef<number | null>(null);
  const abort = useRef<AbortController | null>(null);
  const events = useRef<GraphAskEvent[]>([]);
  const pendingTrace = useRef<GraphAskEvent[]>([]);
  const session = useRef(0);

  const pump = useCallback(() => {
    if (timer.current != null) return;
    const next = queue.current[0];
    if (!next) return;
    const run = () => {
      timer.current = null;
      const action = queue.current.shift();
      if (action) setState(action.apply);
      pump();
    };
    timer.current = window.setTimeout(run, Math.max(0, next.delay * askPace.factor));
  }, []);

  const enqueue = useCallback(
    (actions: Action[]) => {
      queue.current.push(...actions);
      pump();
    },
    [pump]
  );

  const stopTimers = () => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
    queue.current = [];
  };

  /** Turn one server event into reveal actions. */
  const plan = useCallback((event: GraphAskEvent): Action[] => {
    switch (event.type) {
      case 'start':
        return [
          {
            delay: 0,
            apply: (s) =>
              step({ ...s, model: event.model, embeddingModel: event.embedding_model, mode: event.mode }, 'keywords', 'active'),
          },
        ];
      case 'keywords':
        return [
          {
            delay: askPace.keywords,
            apply: (s) =>
              step(
                step({ ...s, lowLevel: event.low_level, highLevel: event.high_level, retrievalMs: event.retrieval_ms }, 'keywords', 'done'),
                'entities',
                'active'
              ),
          },
        ];
      case 'error':
        return [
          {
            delay: 0,
            apply: (s) => ({ ...s, status: 'error', error: event.message }),
          },
        ];
      case 'answer_start':
        return [
          {
            delay: askPace.chunk,
            apply: (s) => step(step({ ...s, answerModel: event.model }, 'evidence', 'done'), 'answer', 'active'),
          },
        ];
      case 'answer_thinking':
        return [{ delay: 0, apply: (s) => ({ ...s, thinkingChars: event.chars }) }];
      case 'answer_delta':
        return typingPieces(event.text).map((piece) => ({
          delay: askPace.typing,
          apply: (s: AskState) => ({ ...s, answer: s.answer + piece }),
        }));
      case 'answer_retry':
        return [{ delay: 0, apply: (s) => ({ ...s, retrying: event.reason }) }];
      case 'answer_done':
        return [
          {
            delay: 0,
            apply: (s) =>
              step({ ...s, answerModel: event.model, fallback: event.fallback, fallbackReason: event.fallback_reason ?? null, retrying: null, citations: event.citations }, 'answer', 'done'),
          },
        ];
      case 'done':
        return [
          {
            delay: 0,
            apply: (s) => ({ ...s, status: s.status === 'error' ? 'error' : 'done', totalMs: event.total_ms }),
          },
        ];
      default:
        return [];
    }
  }, []);

  /**
   * Entities, relations and chunks are staged together once the subgraph has arrived, so every
   * highlighted item is already on the canvas when it lights up.
   */
  const planTrace = useCallback((trace: GraphAskEvent[]): Action[] => {
    const find = <T extends GraphAskEvent['type']>(type: T) =>
      trace.find((e) => e.type === type) as Extract<GraphAskEvent, { type: T }> | undefined;
    const entities = find('entities')?.items ?? [];
    const relations = find('relations')?.items ?? [];
    const subgraph = find('subgraph');
    const chunks = find('chunks')?.items ?? [];
    const actions: Action[] = [];

    actions.push({
      delay: 0,
      apply: (s) => ({
        ...s,
        subgraph: subgraph ? { nodes: subgraph.nodes, edges: subgraph.edges } : null,
        fitKey: s.fitKey + 1,
      }),
    });
    const seeds = entities.filter((e) => e.match !== 'relation');
    for (const e of seeds) {
      actions.push({
        delay: askPace.seed,
        apply: (s) => withNode({ ...s, entities: [...s.entities, e] }, e.id, 'seed'),
      });
    }
    actions.push({ delay: 0, apply: (s) => step(step(s, 'entities', 'done'), 'relations', 'active') });
    const ordered = [...relations.filter((r) => r.via === 'neighbour'), ...relations.filter((r) => r.via !== 'neighbour')];
    for (const r of ordered) {
      const kind: ActivatedLink['kind'] = r.via === 'neighbour' ? 'path' : 'theme';
      actions.push({
        delay: kind === 'path' ? askPace.path : askPace.theme,
        apply: (s) => {
          const activeLinks = new Map(s.activeLinks);
          if (!activeLinks.has(r.id)) activeLinks.set(r.id, { kind, at: now() });
          let next: AskState = { ...s, activeLinks, relations: [...s.relations, r] };
          next = withNode(next, r.src_id, 'reached');
          next = withNode(next, r.tgt_id, 'reached');
          return next;
        },
      });
    }
    const reached = entities.filter((e) => e.match === 'relation');
    actions.push({
      delay: reached.length ? askPace.path : 0,
      apply: (s) => {
        let next: AskState = { ...s, entities: [...s.entities, ...reached] };
        for (const e of reached) next = withNode(next, e.id, 'reached');
        return step(step(next, 'relations', 'done'), 'evidence', 'active');
      },
    });
    for (const c of chunks) {
      actions.push({ delay: askPace.chunk, apply: (s) => ({ ...s, chunks: [...s.chunks, c] }) });
    }
    return actions;
  }, []);

  const feed = useCallback(
    (event: GraphAskEvent) => {
      if (['entities', 'relations', 'subgraph', 'chunks'].includes(event.type)) {
        pendingTrace.current.push(event);
        if (event.type === 'chunks') {
          enqueue(planTrace(pendingTrace.current));
          pendingTrace.current = [];
        }
        return;
      }
      // A stream that skips the trace (error) still flushes whatever arrived.
      if (pendingTrace.current.length && event.type !== 'keywords' && event.type !== 'start') {
        enqueue(planTrace(pendingTrace.current));
        pendingTrace.current = [];
      }
      enqueue(plan(event));
    },
    [enqueue, plan, planTrace]
  );

  const reset = useCallback(() => {
    stopTimers();
    pendingTrace.current = [];
    setSpotlight(new Set());
  }, []);

  const ask = useCallback(
    async (query: string, mode: RetrievalMode) => {
      abort.current?.abort();
      reset();
      const id = ++session.current;
      const controller = new AbortController();
      abort.current = controller;
      events.current = [];
      setState((s) => ({ ...initialState(), status: 'running', query, mode, fitKey: s.fitKey }));
      try {
        await api.askKnowledgeGraph(
          query,
          mode,
          (event) => {
            if (session.current !== id) return;
            events.current.push(event);
            feed(event);
          },
          controller.signal
        );
      } catch (err) {
        if (controller.signal.aborted || session.current !== id) return;
        const message = err instanceof Error ? err.message : 'Graph query failed';
        enqueue([{ delay: 0, apply: (s) => ({ ...s, status: 'error', error: message }) }]);
      }
    },
    [feed, enqueue, reset]
  );

  /** Re-run the recorded trace (no new request). */
  const replay = useCallback(() => {
    if (!events.current.length) return;
    reset();
    const recorded = [...events.current];
    setState((s) => ({ ...initialState(), status: 'running', query: s.query, mode: s.mode, fitKey: s.fitKey }));
    recorded.forEach(feed);
  }, [feed, reset]);

  const stop = useCallback(() => {
    abort.current?.abort();
    session.current++;
    // Show everything that already arrived, immediately.
    const flush = [...queue.current];
    stopTimers();
    setState((s) => {
      let next = flush.reduce((acc, a) => a.apply(acc), s);
      if (next.status === 'running') next = { ...next, status: 'done' };
      return next;
    });
  }, []);

  const clear = useCallback(() => {
    abort.current?.abort();
    session.current++;
    events.current = [];
    reset();
    setState(initialState());
  }, [reset]);

  useEffect(
    () => () => {
      abort.current?.abort();
      if (timer.current != null) window.clearTimeout(timer.current);
    },
    []
  );

  const activation = useMemo<GraphActivation | null>(() => {
    if (state.status === 'idle') return null;
    return {
      nodes: state.activeNodes,
      links: state.activeLinks,
      spotlight,
      focusIds: new Set(state.subgraph?.nodes.map((n) => n.id) ?? []),
      fitKey: state.fitKey,
    };
  }, [state.status, state.activeNodes, state.activeLinks, state.subgraph, state.fitKey, spotlight]);

  return { state, activation, ask, replay, stop, clear, setSpotlight };
}
