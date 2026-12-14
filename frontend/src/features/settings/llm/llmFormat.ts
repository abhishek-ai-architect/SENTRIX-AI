import type { LlmCapability, LlmModel, LlmTier } from '@/types';

export const CAPABILITY_LABELS: Record<LlmCapability, string> = {
  json_mode: 'JSON',
  tools: 'Tools',
  reasoning: 'Reasoning',
  vision: 'Vision',
  long_context: 'Long ctx',
  fast: 'Fast',
};

export const CAPABILITY_HINTS: Record<LlmCapability, string> = {
  json_mode: 'Honours strict JSON response format (required for agent output)',
  tools: 'Native function / tool calling',
  reasoning: 'Extended reasoning tokens',
  vision: 'Accepts image input',
  long_context: 'Context window of 256K tokens or more',
  fast: 'Low-latency, high-throughput serving',
};

export const TIER_LABELS: Record<LlmTier, string> = {
  free: 'Free',
  budget: 'Budget',
  standard: 'Standard',
  premium: 'Premium',
};

export const TIER_STYLES: Record<LlmTier, string> = {
  free: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30',
  budget: 'text-cyan-300 bg-cyan-500/10 border-cyan-500/30',
  standard: 'text-indigo-300 bg-indigo-500/10 border-indigo-500/30',
  premium: 'text-amber-300 bg-amber-500/10 border-amber-500/30',
};

const fmtUsd = (v: number) => (v === 0 ? '$0' : v < 0.1 ? `$${v.toFixed(3)}` : `$${v.toFixed(2)}`);

/** "$0.10 in / $0.50 out", "Free", or "Pricing n/a" (all USD per 1M tokens). */
export function formatCost(model: LlmModel): string {
  const { input_cost_per_m: inp, output_cost_per_m: out } = model;
  if (inp === null || out === null) return 'Pricing n/a';
  if (inp === 0 && out === 0) return 'Free';
  return `${fmtUsd(inp)} in / ${fmtUsd(out)} out`;
}

export function formatContext(tokens: number | null): string | null {
  if (!tokens) return null;
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}M ctx`;
  return `${Math.round(tokens / 1000)}K ctx`;
}

/**
 * Rough cost of one full LangGraph investigation (triage + investigation + response):
 * ~3 calls x (2,500 prompt tokens incl. RAG context + 700 completion tokens).
 */
export function estimateInvestigationCost(model: LlmModel): string | null {
  const { input_cost_per_m: inp, output_cost_per_m: out } = model;
  if (inp === null || out === null) return null;
  if (inp === 0 && out === 0) return '$0 per investigation';
  const usd = (3 * (2500 * inp + 700 * out)) / 1_000_000;
  if (usd < 0.0001) return '< $0.0001 per investigation';
  return `~$${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(3)} per investigation`;
}
