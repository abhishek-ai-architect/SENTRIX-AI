import React, { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Network, Search, Sparkles } from 'lucide-react';
import { clsx } from 'clsx';
import { PremiumButton } from '@/components/ui/PremiumButton';
import { api } from '@/services/api/apiClient';
import { RetrievalMode } from '@/types';

const MODES: { value: RetrievalMode; label: string; hint: string }[] = [
  { value: 'mix', label: 'Mix', hint: 'Graph (local + global) fused with chunk vectors — what agents use' },
  { value: 'hybrid', label: 'Hybrid', hint: 'Local entities + global relationships' },
  { value: 'local', label: 'Local', hint: 'Specific entities (CVE, technique, malware) and their neighbours' },
  { value: 'global', label: 'Global', hint: 'High-level themes via relationships' },
  { value: 'naive', label: 'Naive', hint: 'Plain vector search over chunks' },
];

export const RetrievalPlayground: React.FC = () => {
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<RetrievalMode>('mix');
  const search = useMutation({ mutationFn: () => api.retrieveKnowledge(query.trim(), mode, 5) });
  const data = search.data;

  return (
    <div className="space-y-4">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (query.trim().length >= 3) search.mutate();
        }}
      >
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Retrieval test query"
            placeholder="Ask what an agent would ask, e.g. “contain LockBit on file servers” or “CVE-2024-3400”"
            className="w-full bg-[#0E1118] border border-white/[0.08] rounded-lg pl-9 pr-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
          />
        </div>
        <select
          value={mode}
          onChange={(e) => setMode(e.target.value as RetrievalMode)}
          aria-label="Retrieval mode"
          title={MODES.find((m) => m.value === mode)?.hint}
          className="bg-[#0E1118] border border-white/[0.08] rounded-lg px-2.5 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
        >
          {MODES.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
        <PremiumButton type="submit" isLoading={search.isPending} disabled={query.trim().length < 3} leftIcon={<Sparkles className="w-4 h-4" />}>
          Retrieve
        </PremiumButton>
      </form>
      <p className="text-[11px] text-neutral-500">{MODES.find((m) => m.value === mode)?.hint}</p>

      {search.isError && <p className="text-xs text-red-300">{(search.error as Error).message}</p>}

      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 space-y-2">
            <div className="text-[11px] font-mono text-neutral-500">
              {data.chunks.length} chunks · {data.latency_ms} ms · {data.embedding_model}
            </div>
            {data.chunks.length === 0 && (
              <p className="text-xs text-neutral-400">No trained knowledge matched. Train documents first.</p>
            )}
            {data.chunks.map((c) => (
              <div key={c.chunk_id} className="p-3 rounded-lg bg-[#0E1118] border border-white/[0.06]">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <Link to={`/knowledge/${c.document_id}`} className="text-xs font-semibold text-indigo-300 hover:underline truncate">
                    {c.title}
                    {c.heading ? <span className="text-neutral-500 font-normal"> — {c.heading}</span> : null}
                  </Link>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={clsx(
                        'text-[9px] font-mono uppercase px-1.5 py-0.5 rounded border',
                        c.retrieval.includes('graph')
                          ? 'text-fuchsia-300 border-fuchsia-500/30 bg-fuchsia-500/10'
                          : 'text-sky-300 border-sky-500/30 bg-sky-500/10'
                      )}
                    >
                      {c.retrieval}
                    </span>
                    <span className="text-[10px] font-mono text-emerald-300">{c.relevance_score.toFixed(3)}</span>
                  </div>
                </div>
                <p className="text-xs text-neutral-300 line-clamp-4 whitespace-pre-wrap">{c.text}</p>
              </div>
            ))}
          </div>
          <div className="space-y-3">
            <div>
              <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-neutral-400 mb-1.5">
                <Network className="w-3.5 h-3.5" /> Entities
              </div>
              <div className="flex flex-wrap gap-1.5">
                {data.entities.length === 0 && <span className="text-xs text-neutral-500">—</span>}
                {data.entities.slice(0, 12).map((e) => (
                  <span
                    key={e.id}
                    title={e.description}
                    className="text-[11px] px-2 py-0.5 rounded-md bg-indigo-500/10 border border-indigo-500/30 text-indigo-200"
                  >
                    {e.name} <span className="text-indigo-400/60 font-mono text-[9px]">{e.type}</span>
                  </span>
                ))}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-mono uppercase tracking-wider text-neutral-400 mb-1.5">Relationships</div>
              <ul className="space-y-1.5">
                {data.relations.length === 0 && <li className="text-xs text-neutral-500">—</li>}
                {data.relations.slice(0, 8).map((r) => (
                  <li key={r.id} title={r.description} className="text-[11px] text-neutral-300">
                    <span className="text-white">{r.src}</span>
                    <span className="text-neutral-500"> ↔ </span>
                    <span className="text-white">{r.tgt}</span>
                    <span className="block text-[10px] text-fuchsia-300/80 font-mono">{r.keywords}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
