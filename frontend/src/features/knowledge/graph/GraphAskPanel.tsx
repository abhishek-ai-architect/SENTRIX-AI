import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, CircleDashed, FileText, Loader2, RotateCcw, Sparkles, Square, X } from 'lucide-react';
import { clsx } from 'clsx';
import type { GraphAskChunk, RetrievalMode } from '@/types';
import { TRACE_CYAN, TRACE_GOLD } from './graphModel';
import { AskState, TRACE_STEPS, TraceStepKey, TraceStepStatus } from './useGraphAsk';
import { ShapeGlyph } from './ShapeGlyph';
import { relationLabel } from './graphEncoding';

const MODES: { key: RetrievalMode; label: string; hint: string }[] = [
  { key: 'mix', label: 'Mix', hint: 'Graph (entities + relationships) and chunk vectors, fused' },
  { key: 'hybrid', label: 'Hybrid', hint: 'Entities and relationship themes' },
  { key: 'local', label: 'Local', hint: 'Matched entities and their neighbours' },
  { key: 'global', label: 'Global', hint: 'Relationship themes across the graph' },
  { key: 'naive', label: 'Naive', hint: 'Chunk vectors only (no graph)' },
];

/* ------------------------------------------------------------------ */
/* Ask bar                                                             */
/* ------------------------------------------------------------------ */

export const GraphAskBar: React.FC<{
  running: boolean;
  suggestions: string[];
  onAsk: (query: string, mode: RetrievalMode) => void;
  onStop: () => void;
}> = ({ running, suggestions, onAsk, onStop }) => {
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<RetrievalMode>('mix');
  const [focused, setFocused] = useState(false);
  const valid = query.trim().length >= 2;

  const submit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (running) return onStop();
    if (valid) onAsk(query.trim(), mode);
  };

  return (
    <div className="absolute left-1/2 -translate-x-1/2 bottom-3 z-20 w-[min(680px,calc(100%-24px))]">
      <AnimatePresence>
        {focused && !query && suggestions.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            className="mb-2 flex flex-wrap gap-1.5 justify-center"
          >
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setQuery(s);
                  onAsk(s, mode);
                }}
                className="px-2.5 py-1 rounded-full text-[11px] text-neutral-200 bg-[#151924]/95 border border-white/[0.1] hover:border-amber-300/60 hover:text-white backdrop-blur"
              >
                {s}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
      <form
        onSubmit={submit}
        className={clsx(
          'flex items-center gap-2 pl-3 pr-1.5 py-1.5 rounded-xl bg-[#151924]/95 border backdrop-blur shadow-[0_8px_30px_rgba(0,0,0,0.45)] transition-colors',
          running ? 'border-amber-300/50' : 'border-white/[0.12] focus-within:border-indigo-400/70'
        )}
      >
        <Sparkles className={clsx('w-4 h-4 shrink-0', running ? 'text-amber-300 animate-pulse' : 'text-indigo-300')} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          maxLength={500}
          placeholder="Ask the knowledge graph… e.g. How do attackers use valid accounts?"
          aria-label="Ask the knowledge graph"
          className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder:text-neutral-500 focus:outline-none"
        />
        <select
          value={mode}
          onChange={(e) => setMode(e.target.value as RetrievalMode)}
          aria-label="Retrieval mode"
          title={MODES.find((m) => m.key === mode)?.hint}
          className="bg-[#0B0D12] border border-white/[0.08] rounded-md px-1.5 py-1 text-[11px] text-neutral-300 focus:outline-none focus:border-indigo-500"
        >
          {MODES.map((m) => (
            <option key={m.key} value={m.key} title={m.hint}>
              {m.label}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={!running && !valid}
          className={clsx(
            'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors disabled:opacity-40',
            running ? 'bg-amber-400/15 text-amber-200 hover:bg-amber-400/25' : 'bg-indigo-600 text-white hover:bg-indigo-500'
          )}
        >
          {running ? (
            <>
              <Square className="w-3 h-3 fill-current" /> Stop
            </>
          ) : (
            <>Ask</>
          )}
        </button>
      </form>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Answer rendering (minimal markdown + entity / citation links)       */
/* ------------------------------------------------------------------ */

interface EntityRef {
  id: string;
  name: string;
}

interface AnswerHandlers {
  onEntity: (id: string) => void;
  onEntityHover: (ids: string[]) => void;
  onCitation: (n: number) => void;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function useInlineRenderer(entities: EntityRef[], handlers: AnswerHandlers, citationCount: number) {
  return useMemo(() => {
    const byName = new Map(entities.filter((e) => e.name.length >= 3).map((e) => [e.name.toLowerCase(), e.id]));
    const names = [...byName.keys()].sort((a, b) => b.length - a.length).map(escapeRe);
    const entityAlt = names.length ? `|(?<![\\w-])(${names.join('|')})(?![\\w-])` : '';
    const pattern = new RegExp(
      `(\\*\\*[^*]+\\*\\*)|(\`[^\`]+\`)|(\\[\\d+(?:\\s*,\\s*\\d+)*\\])|((?<![\\w*])[_*][^_*\\n]+[_*](?![\\w*]))${entityAlt}`,
      'gi'
    );

    const render = (text: string, key: string): React.ReactNode[] => {
      const out: React.ReactNode[] = [];
      let last = 0;
      let i = 0;
      pattern.lastIndex = 0;
      const matches = [...text.matchAll(pattern)];
      for (const m of matches) {
        const start = m.index ?? 0;
        if (start > last) out.push(text.slice(last, start));
        const k = `${key}-${i++}`;
        const [whole, bold, code, cite, italic, entity] = m;
        if (bold) out.push(<strong key={k} className="text-white font-semibold">{render(bold.slice(2, -2), k)}</strong>);
        else if (code) out.push(<code key={k} className="px-1 rounded bg-white/[0.06] text-[12px]">{code.slice(1, -1)}</code>);
        else if (cite) {
          const ns = cite.slice(1, -1).split(',').map((n) => Number(n.trim()));
          out.push(
            <span key={k} className="whitespace-nowrap">
              {ns.map((n) =>
                n >= 1 && n <= citationCount ? (
                  <button
                    key={n}
                    type="button"
                    onClick={() => handlers.onCitation(n)}
                    aria-label={`Source ${n}`}
                    className="mx-[1px] px-1 rounded text-[10px] font-mono align-[1px] bg-indigo-500/20 text-indigo-200 hover:bg-indigo-500/40"
                  >
                    {n}
                  </button>
                ) : (
                  <span key={n} className="text-[10px] font-mono text-neutral-500">[{n}]</span>
                )
              )}
            </span>
          );
        } else if (italic) out.push(<em key={k} className="text-neutral-400">{render(italic.slice(1, -1), k)}</em>);
        else if (entity) {
          const id = byName.get(entity.toLowerCase());
          out.push(
            id ? (
              <button
                key={k}
                type="button"
                onClick={() => handlers.onEntity(id)}
                onMouseEnter={() => handlers.onEntityHover([id])}
                onMouseLeave={() => handlers.onEntityHover([])}
                onFocus={() => handlers.onEntityHover([id])}
                onBlur={() => handlers.onEntityHover([])}
                className="text-amber-200 underline decoration-amber-300/40 decoration-dotted underline-offset-2 hover:text-amber-100 hover:decoration-amber-200"
                title="Show on graph"
              >
                {entity}
              </button>
            ) : (
              entity
            )
          );
        } else out.push(whole);
        last = start + whole.length;
      }
      if (last < text.length) out.push(text.slice(last));
      return out;
    };
    return render;
  }, [entities, handlers, citationCount]);
}

const AnswerBody: React.FC<{
  text: string;
  entities: EntityRef[];
  handlers: AnswerHandlers;
  citationCount: number;
  streaming: boolean;
}> = ({ text, entities, handlers, citationCount, streaming }) => {
  const inline = useInlineRenderer(entities, handlers, citationCount);
  const blocks: React.ReactNode[] = [];
  let list: { ordered: boolean; items: React.ReactNode[] } | null = null;
  const flushList = () => {
    if (!list) return;
    const Tag = list.ordered ? 'ol' : 'ul';
    blocks.push(
      <Tag key={`l${blocks.length}`} className={clsx('pl-4 space-y-1', list.ordered ? 'list-decimal' : 'list-disc marker:text-neutral-600')}>
        {list.items}
      </Tag>
    );
    list = null;
  };
  text.split('\n').forEach((raw, idx) => {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const heading = line.match(/^\s*#{1,4}\s+(.*)$/);
    if (bullet || numbered) {
      const ordered = !!numbered;
      if (list && list.ordered !== ordered) flushList();
      if (!list) list = { ordered, items: [] };
      list.items.push(<li key={idx}>{inline((bullet ?? numbered)![1], `i${idx}`)}</li>);
      return;
    }
    flushList();
    if (!line.trim()) return;
    if (heading) {
      blocks.push(
        <p key={idx} className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400 pt-1">
          {inline(heading[1], `h${idx}`)}
        </p>
      );
      return;
    }
    blocks.push(<p key={idx}>{inline(line, `p${idx}`)}</p>);
  });
  flushList();
  return (
    <div className="space-y-2 text-[13px] leading-relaxed text-neutral-200" aria-live="polite">
      {blocks}
      {streaming && <span className="inline-block w-1.5 h-3.5 align-middle bg-amber-300/80 animate-pulse" aria-hidden="true" />}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Trace panel                                                         */
/* ------------------------------------------------------------------ */

const StepIcon: React.FC<{ status: TraceStepStatus }> = ({ status }) =>
  status === 'done' ? (
    <span className="w-5 h-5 rounded-full bg-emerald-500/15 text-emerald-300 flex items-center justify-center">
      <Check className="w-3 h-3" />
    </span>
  ) : status === 'active' ? (
    <span className="w-5 h-5 rounded-full bg-amber-400/15 text-amber-300 flex items-center justify-center">
      <Loader2 className="w-3 h-3 animate-spin" />
    </span>
  ) : (
    <span className="w-5 h-5 rounded-full text-neutral-600 flex items-center justify-center">
      <CircleDashed className="w-3.5 h-3.5" />
    </span>
  );

const MATCH_LABEL: Record<string, string> = { exact: 'exact id', semantic: 'semantic', relation: 'via relation' };

export const GraphTracePanel: React.FC<{
  state: AskState;
  onSelectEntity: (id: string) => void;
  onSpotlight: (ids: string[]) => void;
  onReplay: () => void;
  onClear: () => void;
}> = ({ state, onSelectEntity, onSpotlight, onReplay, onClear }) => {
  const [activeChunk, setActiveChunk] = useState<number | null>(null);
  const chunkRefs = useRef(new Map<number, HTMLLIElement>());
  const running = state.status === 'running';

  useEffect(() => setActiveChunk(null), [state.query]);

  const entityRefs = useMemo<EntityRef[]>(() => {
    const seen = new Map<string, EntityRef>();
    for (const n of state.subgraph?.nodes ?? []) seen.set(n.id, { id: n.id, name: n.name });
    for (const e of state.entities) seen.set(e.id, { id: e.id, name: e.name });
    return [...seen.values()];
  }, [state.subgraph, state.entities]);

  const chunkByN = useMemo(() => new Map(state.chunks.map((c) => [c.n, c])), [state.chunks]);
  const handlers = useMemo<AnswerHandlers>(
    () => ({
      onEntity: onSelectEntity,
      onEntityHover: onSpotlight,
      onCitation: (n) => {
        setActiveChunk(n);
        const c = chunkByN.get(n);
        onSpotlight(c?.entity_ids ?? []);
        chunkRefs.current.get(n)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
      },
    }),
    [onSelectEntity, onSpotlight, chunkByN]
  );

  const seeds = state.entities.filter((e) => e.match !== 'relation');
  const reached = state.entities.filter((e) => e.match === 'relation');
  const showAnswer = state.steps.answer !== 'pending' || !!state.answer;
  const nothingFound = state.status === 'done' && !state.entities.length && !state.chunks.length;

  const stepBody = (key: TraceStepKey): React.ReactNode => {
    switch (key) {
      case 'keywords':
        return state.lowLevel.length || state.highLevel.length ? (
          <div className="flex flex-wrap gap-1">
            {state.lowLevel.map((k) => (
              <span key={`l-${k}`} className="px-1.5 py-0.5 rounded text-[10px] font-mono border" style={{ borderColor: `${TRACE_GOLD}80`, color: '#FDE7B0' }} title="Identifier (low-level keyword)">
                {k}
              </span>
            ))}
            {state.highLevel.map((k) => (
              <span key={`h-${k}`} className="px-1.5 py-0.5 rounded text-[10px] border" style={{ borderColor: `${TRACE_CYAN}66`, color: '#BAE6FD' }} title="Theme (high-level keyword)">
                {k}
              </span>
            ))}
          </div>
        ) : state.steps.keywords === 'done' ? (
          <p className="text-[11px] text-neutral-500">No identifiers; matching by meaning.</p>
        ) : null;
      case 'entities':
        return seeds.length ? (
          <ul className="space-y-0.5">
            {seeds.map((e) => (
              <motion.li key={e.id} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }}>
                <button
                  type="button"
                  onClick={() => onSelectEntity(e.id)}
                  onMouseEnter={() => onSpotlight([e.id])}
                  onMouseLeave={() => onSpotlight([])}
                  className="w-full flex items-center gap-2 px-1.5 py-1 rounded-md hover:bg-white/[0.05] text-left"
                >
                  <ShapeGlyph type={e.type} size={10} />
                  <span className="flex-1 min-w-0 truncate text-xs text-white">{e.name}</span>
                  <span className="text-[9px] font-mono uppercase text-amber-200/80">{MATCH_LABEL[e.match]}</span>
                  <span className="text-[10px] font-mono text-neutral-500 tabular-nums">{e.score.toFixed(2)}</span>
                </button>
              </motion.li>
            ))}
          </ul>
        ) : null;
      case 'relations':
        return state.relations.length ? (
          <ul className="space-y-0.5">
            {state.relations.map((r) => (
              <motion.li key={r.id} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }}>
                <button
                  type="button"
                  onMouseEnter={() => onSpotlight([r.src_id, r.tgt_id])}
                  onMouseLeave={() => onSpotlight([])}
                  onClick={() => onSelectEntity(r.via === 'neighbour' && r.from_entity_id === r.src_id ? r.tgt_id : r.src_id)}
                  className="w-full flex items-center gap-1.5 px-1.5 py-1 rounded-md hover:bg-white/[0.05] text-left text-[11px]"
                  title={r.via === 'neighbour' ? 'Traversed from a matched entity' : 'Matched the question’s themes'}
                >
                  <span className="w-0.5 self-stretch rounded" style={{ background: r.via === 'neighbour' ? TRACE_GOLD : TRACE_CYAN }} aria-hidden="true" />
                  <span className="truncate text-neutral-200 max-w-[34%]">{r.src}</span>
                  <span className="shrink-0 text-[9px] font-mono text-neutral-500">{relationLabel(r.keywords)}</span>
                  <span className="truncate text-neutral-200 max-w-[34%]">{r.tgt}</span>
                </button>
              </motion.li>
            ))}
            {reached.length > 0 && (
              <li className="px-1.5 pt-1 text-[10px] text-neutral-500">
                + {reached.length} entit{reached.length === 1 ? 'y' : 'ies'} reached through these relationships
              </li>
            )}
          </ul>
        ) : null;
      case 'evidence':
        return state.chunks.length ? (
          <ol className="space-y-1">
            {state.chunks.map((c) => (
              <ChunkRow
                key={c.chunk_id}
                chunk={c}
                active={activeChunk === c.n}
                refCb={(el) => {
                  if (el) chunkRefs.current.set(c.n, el);
                  else chunkRefs.current.delete(c.n);
                }}
                onHover={(on) => onSpotlight(on ? c.entity_ids : [])}
                onClick={() => setActiveChunk(activeChunk === c.n ? null : c.n)}
              />
            ))}
          </ol>
        ) : null;
      default:
        return null;
    }
  };

  return (
    <div className="h-full flex flex-col" aria-label="Agent trace">
      <div className="px-4 pt-3 pb-2 border-b border-white/[0.06]">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-amber-200/90">
            <Sparkles className="w-3 h-3" /> Agent trace
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onReplay}
              disabled={running}
              className="flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-neutral-300 hover:text-white hover:bg-white/[0.06] disabled:opacity-40"
              title="Replay the trace"
            >
              <RotateCcw className="w-3 h-3" /> Replay
            </button>
            <button
              type="button"
              onClick={onClear}
              aria-label="Clear query"
              title="Clear query (Esc)"
              className="p-1 rounded-md text-neutral-400 hover:text-white hover:bg-white/[0.06]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        <p className="mt-1 text-sm font-medium text-white leading-snug">{state.query}</p>
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-neutral-400" aria-label="Trace legend">
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full border-2" style={{ borderColor: TRACE_GOLD, boxShadow: `0 0 6px ${TRACE_GOLD}` }} /> matched entity
          </span>
          <span className="flex items-center gap-1">
            <span className="w-4 h-0.5 rounded" style={{ background: TRACE_GOLD }} /> traversed relationship
          </span>
          <span className="flex items-center gap-1">
            <span className="w-4 h-0.5 rounded" style={{ background: TRACE_CYAN }} /> theme match
          </span>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-4">
        {state.error && (
          <div role="alert" className="text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
            {state.error}
          </div>
        )}

        <AnimatePresence>
          {showAnswer && (
            <motion.section
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="rounded-lg border border-amber-300/20 bg-amber-300/[0.04] p-3"
              aria-label="Answer"
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-mono uppercase tracking-wider text-neutral-400">Answer</span>
                {state.answerModel && (
                  <span className="text-[10px] font-mono text-neutral-500 truncate max-w-[60%]" title={state.answerModel}>
                    {state.fallback ? 'offline engine' : state.answerModel}
                  </span>
                )}
              </div>
              {state.fallback && state.fallbackReason && state.steps.answer === 'done' && (
                <p role="status" className="mb-2 rounded-md border border-[#fbb315]/35 bg-[#fbb315]/10 px-2 py-1.5 text-[11px] text-[#fde3a1]">
                  The AI model did not answer: {state.fallbackReason}. Showing the offline engine's answer from the same retrieved context.
                </p>
              )}
              {state.answer ? (
                <AnswerBody
                  text={state.answer}
                  entities={entityRefs}
                  handlers={handlers}
                  citationCount={state.chunks.length}
                  streaming={state.steps.answer === 'active'}
                />
              ) : (
                <p className="flex items-center gap-2 text-xs text-neutral-400" data-testid="answer-pending">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  {state.retrying
                    ? `${state.retrying}; retrying once…`
                    : state.thinkingChars > 0
                    ? `Model is reasoning over the retrieved context… (~${Math.round(state.thinkingChars / 4)} tokens)`
                    : 'Writing from the retrieved context…'}
                </p>
              )}
            </motion.section>
          )}
        </AnimatePresence>

        {nothingFound && (
          <p className="text-xs text-neutral-400">
            Nothing in the trained graph matched this question, so nothing lit up. Try other wording or train a document that covers it.
          </p>
        )}

        <section aria-label="Retrieval steps">
          <p className="text-[10px] font-mono uppercase tracking-wider text-neutral-500 mb-2">How the agent found this</p>
          <ol className="relative space-y-3">
            {TRACE_STEPS.map((s, i) => {
              const status = state.steps[s.key];
              const body = s.key === 'answer' ? null : stepBody(s.key);
              return (
                <li key={s.key} className="relative pl-7" data-step={s.key} data-status={status}>
                  {i < TRACE_STEPS.length - 1 && (
                    <span className="absolute left-[9px] top-6 bottom-[-12px] w-px bg-white/[0.08]" aria-hidden="true" />
                  )}
                  <span className="absolute left-0 top-0">
                    <StepIcon status={status} />
                  </span>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className={clsx('text-xs font-semibold', status === 'pending' ? 'text-neutral-500' : 'text-neutral-100')}>
                      {s.label}
                    </span>
                    <StepCount state={state} step={s.key} />
                  </div>
                  <p className="text-[10px] text-neutral-500">{s.detail}</p>
                  {body && <div className="mt-1.5">{body}</div>}
                </li>
              );
            })}
          </ol>
        </section>
      </div>

      <div className="px-4 py-2 border-t border-white/[0.06] text-[10px] font-mono text-neutral-500 flex flex-wrap gap-x-3">
        {state.retrievalMs != null && <span>retrieval {state.retrievalMs} ms</span>}
        {state.totalMs != null && <span>total {(state.totalMs / 1000).toFixed(1)} s</span>}
        <span>mode {state.mode}</span>
        {state.embeddingModel && <span className="truncate">{state.embeddingModel}</span>}
      </div>
    </div>
  );
};

const StepCount: React.FC<{ state: AskState; step: TraceStepKey }> = ({ state, step }) => {
  const n =
    step === 'keywords'
      ? state.lowLevel.length + state.highLevel.length
      : step === 'entities'
        ? state.entities.filter((e) => e.match !== 'relation').length
        : step === 'relations'
          ? state.relations.length
          : step === 'evidence'
            ? state.chunks.length
            : null;
  if (n == null || state.steps[step] === 'pending') return null;
  return <span className="text-[10px] font-mono text-neutral-500 tabular-nums">{n}</span>;
};

const ChunkRow: React.FC<{
  chunk: GraphAskChunk;
  active: boolean;
  refCb: (el: HTMLLIElement | null) => void;
  onHover: (on: boolean) => void;
  onClick: () => void;
}> = ({ chunk, active, refCb, onHover, onClick }) => (
  <motion.li ref={refCb} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }}>
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      aria-expanded={active}
      className={clsx(
        'w-full text-left px-2 py-1.5 rounded-md border transition-colors',
        active ? 'border-indigo-400/50 bg-indigo-500/10' : 'border-transparent hover:bg-white/[0.04]'
      )}
    >
      <span className="flex items-center gap-1.5">
        <span className="px-1 rounded text-[10px] font-mono bg-indigo-500/20 text-indigo-200">{chunk.n}</span>
        <FileText className="w-3 h-3 text-neutral-500 shrink-0" />
        <span className="flex-1 min-w-0 truncate text-[11px] text-neutral-200">
          {chunk.title}
          {chunk.heading ? <span className="text-neutral-500"> · {chunk.heading}</span> : null}
        </span>
        <span className="text-[10px] font-mono text-neutral-500 tabular-nums">{chunk.score.toFixed(3)}</span>
      </span>
      <span className={clsx('mt-1 block text-[11px] leading-snug text-neutral-400', !active && 'line-clamp-2')}>{chunk.excerpt}</span>
    </button>
  </motion.li>
);
