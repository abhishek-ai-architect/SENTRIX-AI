import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowLeftRight, Crosshair, FileText, Quote, X } from 'lucide-react';
import { SkeletonLoader } from '@/components/ui/SkeletonLoader';
import { api } from '@/services/api/apiClient';
import { GraphEdge, GraphNode } from '@/types';
import { ShapeGlyph } from './ShapeGlyph';
import { typeMeta } from './graphEncoding';

function highlight(text: string, needle: string): React.ReactNode {
  const i = text.toLowerCase().indexOf(needle.toLowerCase());
  if (i < 0 || !needle) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark className="bg-indigo-500/25 text-white rounded px-0.5">{text.slice(i, i + needle.length)}</mark>
      {text.slice(i + needle.length)}
    </>
  );
}

const panelMotion = {
  initial: { x: 24, opacity: 0 },
  animate: { x: 0, opacity: 1 },
  exit: { x: 24, opacity: 0 },
  transition: { type: 'spring', stiffness: 320, damping: 30 },
} as const;

interface EntityInspectorProps {
  entityId: string;
  onClose: () => void;
  onSelect: (id: string) => void;
  onFocus: (id: string) => void;
  focusedId: string | null;
}

export const EntityInspector: React.FC<EntityInspectorProps> = ({ entityId, onClose, onSelect, onFocus, focusedId }) => {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['graphEntity', entityId],
    queryFn: () => api.getGraphEntity(entityId),
    staleTime: 30_000,
  });

  return (
    <motion.aside key={entityId} {...panelMotion} className="h-full flex flex-col" aria-label="Entity details">
      <div className="flex items-start justify-between gap-2 p-4 border-b border-white/[0.06]">
        {isLoading || !data ? (
          <SkeletonLoader className="h-10 w-48" />
        ) : (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-neutral-400">
              <ShapeGlyph type={data.entity_type} size={11} />
              {typeMeta(data.entity_type).label}
            </div>
            <h3 className="text-base font-semibold text-white leading-snug break-words mt-0.5">{data.name}</h3>
          </div>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="p-1 rounded-md text-neutral-400 hover:text-white hover:bg-white/[0.08]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {isError && <p className="p-4 text-xs text-red-300">This entity is no longer in the trained index.</p>}

      {data && (
        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          <p className="text-xs text-neutral-300 leading-relaxed">{data.description}</p>

          <dl className="grid grid-cols-3 gap-2 text-center">
            {[
              ['Connections', data.degree],
              ['Source chunks', data.chunks.length],
              ['Documents', data.documents.length],
            ].map(([label, value]) => (
              <div key={label as string} className="p-2 rounded-lg bg-white/[0.03] border border-white/[0.06]">
                <dd className="text-sm font-semibold text-white font-mono">{value}</dd>
                <dt className="text-[9px] uppercase tracking-wider text-neutral-500 font-mono">{label}</dt>
              </div>
            ))}
          </dl>

          <button
            type="button"
            onClick={() => onFocus(data.id)}
            disabled={focusedId === data.id}
            className="w-full flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-on-accent disabled:opacity-50 transition-colors"
          >
            <Crosshair className="w-3.5 h-3.5" />
            {focusedId === data.id ? 'Showing this neighbourhood' : 'Focus on its neighbourhood'}
          </button>

          <section>
            <h4 className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-neutral-400 mb-2">
              <ArrowLeftRight className="w-3.5 h-3.5" /> Relationships ({data.neighbours.length})
            </h4>
            <ul className="space-y-1.5">
              {data.neighbours.map((n, i) => (
                <motion.li
                  key={n.relation_id}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: Math.min(i, 12) * 0.025 }}
                >
                  <button
                    type="button"
                    onClick={() => onSelect(n.entity_id)}
                    className="w-full text-left p-2 rounded-lg bg-white/[0.02] border border-white/[0.06] hover:border-indigo-500/40 hover:bg-indigo-500/5 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-xs text-white min-w-0">
                        <ShapeGlyph type={n.entity_type} size={10} />
                        <span className="truncate">{n.name}</span>
                      </span>
                      <span className="text-[10px] font-mono text-neutral-500 shrink-0">w {n.weight}</span>
                    </div>
                    <div className="text-[10px] font-mono text-neutral-400 mt-0.5 truncate">{n.keywords}</div>
                    {n.description && (
                      <p className="text-[11px] text-neutral-500 mt-0.5 line-clamp-2">{n.description}</p>
                    )}
                  </button>
                </motion.li>
              ))}
              {data.neighbours.length === 0 && <li className="text-xs text-neutral-500">No relationships.</li>}
            </ul>
          </section>

          <section>
            <h4 className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-neutral-400 mb-2">
              <Quote className="w-3.5 h-3.5" /> Evidence from source chunks
            </h4>
            <ul className="space-y-2">
              {data.chunks.map((c) => (
                <li key={c.chunk_id} className="p-2.5 rounded-lg bg-sunken border border-white/[0.06]">
                  <Link to={`/knowledge/${c.document_id}`} className="text-[11px] font-medium text-indigo-300 hover:underline">
                    {c.title}
                    {c.heading ? <span className="text-neutral-500 font-normal"> — {c.heading}</span> : null}
                  </Link>
                  <p className="text-[11px] text-neutral-300 leading-relaxed mt-1">{highlight(c.excerpt, data.name)}</p>
                </li>
              ))}
            </ul>
          </section>

          <section>
            <h4 className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-neutral-400 mb-2">
              <FileText className="w-3.5 h-3.5" /> Documents
            </h4>
            <ul className="space-y-1">
              {data.documents.map((d) => (
                <li key={d.id}>
                  <Link to={`/knowledge/${d.id}`} className="text-xs text-neutral-200 hover:text-indigo-300">
                    {d.title}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </motion.aside>
  );
};

export const RelationInspector: React.FC<{
  edge: GraphEdge;
  nodes: Map<string, GraphNode>;
  onClose: () => void;
  onSelect: (id: string) => void;
}> = ({ edge, nodes, onClose, onSelect }) => {
  const src = nodes.get(edge.source);
  const tgt = nodes.get(edge.target);
  return (
    <motion.aside key={edge.id} {...panelMotion} className="h-full flex flex-col" aria-label="Relationship details">
      <div className="flex items-start justify-between gap-2 p-4 border-b border-white/[0.06]">
        <div>
          <div className="text-[10px] font-mono uppercase tracking-wider text-neutral-400">Relationship</div>
          <h3 className="text-sm font-semibold text-white mt-0.5">{edge.keywords || 'related to'}</h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="p-1 rounded-md text-neutral-400 hover:text-white hover:bg-white/[0.08]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="p-4 space-y-4">
        <div className="flex items-center gap-2">
          {[src, tgt].map((n, i) =>
            n ? (
              <React.Fragment key={n.id}>
                {i === 1 && <ArrowLeftRight className="w-4 h-4 text-neutral-500 shrink-0" />}
                <button
                  type="button"
                  onClick={() => onSelect(n.id)}
                  className="flex-1 min-w-0 p-2 rounded-lg bg-white/[0.03] border border-white/[0.08] hover:border-indigo-500/40 text-left"
                >
                  <span className="flex items-center gap-1.5 text-xs text-white">
                    <ShapeGlyph type={n.entity_type} size={10} />
                    <span className="truncate">{n.name}</span>
                  </span>
                  <span className="text-[10px] text-neutral-500">{typeMeta(n.entity_type).label}</span>
                </button>
              </React.Fragment>
            ) : null
          )}
        </div>
        <p className="text-xs text-neutral-300 leading-relaxed">{edge.description || 'No description recorded.'}</p>
        <div className="text-[11px] font-mono text-neutral-500">Weight {edge.weight} (sum of extraction strength across chunks)</div>
      </div>
    </motion.aside>
  );
};
