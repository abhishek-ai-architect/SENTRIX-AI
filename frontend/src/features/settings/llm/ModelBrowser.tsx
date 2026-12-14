import React, { useMemo, useState } from 'react';
import { Check, RefreshCw, Search, Sparkles } from 'lucide-react';
import { clsx } from 'clsx';
import type { LlmCapability, LlmModel, LlmTier } from '@/types';
import {
  CAPABILITY_HINTS,
  CAPABILITY_LABELS,
  TIER_LABELS,
  TIER_STYLES,
  estimateInvestigationCost,
  formatContext,
  formatCost,
} from './llmFormat';

type TierFilter = 'all' | LlmTier;

interface ModelBrowserProps {
  models: LlmModel[];
  selectedId: string;
  onSelect: (modelId: string) => void;
  disabled?: boolean;
  /** Live catalog controls (omit when the provider has no live catalog). */
  liveCatalog?: {
    loading: boolean;
    loaded: boolean;
    count: number;
    onLoad: () => void;
    showingLive: boolean;
    onToggle: (live: boolean) => void;
  };
}

const TIER_FILTERS: TierFilter[] = ['all', 'free', 'budget', 'standard', 'premium'];
const CAPABILITY_FILTERS: LlmCapability[] = ['json_mode', 'tools', 'reasoning', 'vision', 'long_context', 'fast'];

const chipBase =
  'px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/70';

export const ModelBrowser: React.FC<ModelBrowserProps> = ({ models, selectedId, onSelect, disabled, liveCatalog }) => {
  const [query, setQuery] = useState('');
  const [tier, setTier] = useState<TierFilter>('all');
  const [caps, setCaps] = useState<LlmCapability[]>([]);

  const tierCounts = useMemo(() => {
    const counts: Record<string, number> = { all: models.length };
    for (const m of models) if (m.tier) counts[m.tier] = (counts[m.tier] ?? 0) + 1;
    return counts;
  }, [models]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return models.filter((m) => {
      if (tier !== 'all' && m.tier !== tier) return false;
      if (caps.length && !caps.every((c) => m.capabilities.includes(c))) return false;
      if (q && !`${m.id} ${m.name} ${m.description}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [models, query, tier, caps]);

  const toggleCap = (c: LlmCapability) =>
    setCaps((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="block text-xs font-medium text-neutral-300">Model</label>
        {liveCatalog && (
          <div className="flex items-center gap-2">
            {liveCatalog.loaded && (
              <div className="flex rounded-md border border-white/[0.08] overflow-hidden" role="group" aria-label="Model source">
                {[
                  { live: false, label: 'Curated' },
                  { live: true, label: `Live (${liveCatalog.count})` },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => liveCatalog.onToggle(opt.live)}
                    aria-pressed={liveCatalog.showingLive === opt.live}
                    className={clsx(
                      'px-2.5 py-1 text-[11px] font-medium cursor-pointer',
                      liveCatalog.showingLive === opt.live
                        ? 'bg-indigo-600/25 text-indigo-300'
                        : 'text-neutral-400 hover:text-neutral-200'
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={liveCatalog.onLoad}
              disabled={disabled || liveCatalog.loading}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium text-neutral-300 border border-white/[0.1] hover:bg-white/[0.05] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={clsx('w-3 h-3', liveCatalog.loading && 'animate-spin')} />
              {liveCatalog.loaded ? 'Refresh live catalog' : 'Load live catalog'}
            </button>
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="space-y-2">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-neutral-500 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search models by name or ID..."
            aria-label="Search models"
            className="w-full bg-[#181D29] border border-white/[0.08] text-xs text-neutral-200 rounded-lg pl-8 pr-3 py-2 focus:outline-none focus:border-indigo-500"
          />
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by cost tier">
          {TIER_FILTERS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTier(t)}
              aria-pressed={tier === t}
              className={clsx(
                chipBase,
                tier === t
                  ? 'bg-indigo-600/20 text-indigo-300 border-indigo-500/40'
                  : 'text-neutral-400 border-white/[0.08] hover:text-neutral-200'
              )}
            >
              {t === 'all' ? 'All' : TIER_LABELS[t]}
              <span className="ml-1 text-neutral-500 tabular-nums">{tierCounts[t] ?? 0}</span>
            </button>
          ))}
          <span className="w-px bg-white/[0.08] mx-1" aria-hidden />
          {CAPABILITY_FILTERS.map((c) => (
            <button
              key={c}
              type="button"
              title={CAPABILITY_HINTS[c]}
              onClick={() => toggleCap(c)}
              aria-pressed={caps.includes(c)}
              className={clsx(
                chipBase,
                caps.includes(c)
                  ? 'bg-white/[0.08] text-white border-white/[0.2]'
                  : 'text-neutral-500 border-white/[0.06] hover:text-neutral-300'
              )}
            >
              {CAPABILITY_LABELS[c]}
            </button>
          ))}
        </div>
      </div>

      {/* Model list */}
      <div
        role="radiogroup"
        aria-label="Available models"
        className="max-h-[360px] overflow-y-auto rounded-xl border border-white/[0.06] divide-y divide-white/[0.04] bg-black/20"
      >
        {filtered.length === 0 && (
          <div className="p-6 text-center text-xs text-neutral-500">
            No models match these filters. You can still type a custom model ID below.
          </div>
        )}
        {filtered.map((m) => {
          const selected = m.id === selectedId;
          const ctx = formatContext(m.context_window);
          const estimate = estimateInvestigationCost(m);
          return (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => onSelect(m.id)}
              className={clsx(
                'w-full text-left px-3.5 py-3 flex items-start gap-3 transition-colors cursor-pointer disabled:cursor-not-allowed',
                selected ? 'bg-indigo-600/[0.12]' : 'hover:bg-white/[0.03]'
              )}
            >
              <span
                className={clsx(
                  'mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0',
                  selected ? 'border-indigo-400 bg-indigo-500' : 'border-white/[0.2]'
                )}
              >
                {selected && <Check className="w-2.5 h-2.5 text-white" />}
              </span>
              <span className="flex-1 min-w-0">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-semibold text-white">{m.name}</span>
                  {m.recommended && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-300 bg-amber-500/10 border border-amber-500/30 px-1.5 py-px rounded">
                      <Sparkles className="w-2.5 h-2.5" />
                      Recommended
                    </span>
                  )}
                  {m.tier && (
                    <span className={clsx('text-[10px] font-medium px-1.5 py-px rounded border', TIER_STYLES[m.tier])}>
                      {TIER_LABELS[m.tier]}
                    </span>
                  )}
                </span>
                <span className="block font-mono text-[11px] text-neutral-500 truncate mt-0.5">{m.id}</span>
                {m.description && <span className="block text-[11px] text-neutral-400 mt-1 line-clamp-2">{m.description}</span>}
                <span className="flex flex-wrap items-center gap-1 mt-1.5">
                  {m.capabilities.map((c) => (
                    <span
                      key={c}
                      title={CAPABILITY_HINTS[c]}
                      className="text-[10px] text-neutral-300 bg-white/[0.05] border border-white/[0.06] px-1.5 py-px rounded"
                    >
                      {CAPABILITY_LABELS[c] ?? c}
                    </span>
                  ))}
                </span>
              </span>
              <span className="text-right shrink-0 pl-2">
                <span className="block text-xs font-mono tabular-nums text-neutral-200">{formatCost(m)}</span>
                {m.input_cost_per_m !== null && (m.input_cost_per_m > 0 || (m.output_cost_per_m ?? 0) > 0) && (
                  <span className="block text-[10px] text-neutral-500">per 1M tokens</span>
                )}
                {ctx && <span className="block text-[10px] font-mono text-neutral-500 mt-0.5">{ctx}</span>}
                {estimate && <span className="block text-[10px] text-neutral-500 mt-0.5">{estimate}</span>}
              </span>
            </button>
          );
        })}
      </div>
      <p className="text-[11px] text-neutral-500">
        Showing {filtered.length} of {models.length}. Prices are USD per 1M tokens (input / output); free models are rate-limited.
      </p>
    </div>
  );
};
