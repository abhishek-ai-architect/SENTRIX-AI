import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, BookOpen, Boxes, ExternalLink, GraduationCap, Network, RefreshCw } from 'lucide-react';
import { clsx } from 'clsx';
import { ErrorState } from '@/components/ui/ErrorState';
import { PremiumButton } from '@/components/ui/PremiumButton';
import { PremiumCard, PremiumCardBody, PremiumCardHeader } from '@/components/ui/PremiumCard';
import { SkeletonLoader } from '@/components/ui/SkeletonLoader';
import { api } from '@/services/api/apiClient';
import { useAuthStore } from '@/stores/authStore';
import { KnowledgeDocument } from '@/types';
import { KnowledgeStatusBadge, TrainingStepper } from './components/TrainingProgress';
import { DocumentPipeline } from './threats/PipelineSteps';
import { formatBytes, formatNumber, isTraining } from './knowledgeUi';

type Tab = 'content' | 'chunks' | 'graph';

export const KnowledgeDetailPage: React.FC = () => {
  const { documentId } = useParams<{ documentId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const canEdit = user?.role === 'admin' || user?.role === 'analyst';
  const [tab, setTab] = useState<Tab>('content');

  const { data: doc, isLoading, error } = useQuery({
    queryKey: ['knowledgeDoc', documentId],
    queryFn: () => api.getKnowledgeDoc(documentId!),
    enabled: !!documentId,
    refetchInterval: (q) => {
      const d = q.state.data as KnowledgeDocument | undefined;
      return d && isTraining(d) ? 1200 : false;
    },
  });

  const indexed = doc?.status === 'INDEXED';
  const { data: chunks, isLoading: chunksLoading } = useQuery({
    queryKey: ['knowledgeChunks', documentId, doc?.trained_at],
    queryFn: () => api.getKnowledgeChunks(documentId!),
    enabled: !!documentId && tab === 'chunks',
  });
  const { data: graph, isLoading: graphLoading } = useQuery({
    queryKey: ['knowledgeGraph', documentId, doc?.trained_at],
    queryFn: () => api.getKnowledgeGraph(documentId!),
    enabled: !!documentId && tab === 'graph',
  });

  const train = useMutation({
    mutationFn: () => api.trainKnowledgeDocument(documentId!),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['knowledgeDoc', documentId] });
      queryClient.invalidateQueries({ queryKey: ['knowledgeDocs'] });
    },
  });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <SkeletonLoader className="h-8 w-48" />
        <SkeletonLoader className="h-64 w-full" />
      </div>
    );
  }

  if (error || !doc) {
    return (
      <ErrorState
        title="Document Not Found"
        message={`Knowledge reference ${documentId} could not be retrieved.`}
        onRetry={() => navigate('/knowledge')}
      />
    );
  }

  const meta: [string, React.ReactNode][] = [
    ['Source', doc.source_type],
    ['File', doc.original_filename ?? '—'],
    ['Size', formatBytes(doc.file_size_bytes)],
    ['Pages', doc.page_count ?? '—'],
    ['Characters', formatNumber(doc.char_count)],
    ['Tokens', formatNumber(doc.token_count)],
    ['Chunks', formatNumber(doc.chunk_count)],
    ['Graph nodes', formatNumber(doc.entity_count)],
    ['Relationships', formatNumber(doc.relation_count)],
    ['Embedded', doc.is_embedded ? 'Yes' : 'No'],
    ['Embedding model', doc.embedding_model ?? '—'],
    ['Extraction', doc.extraction_method ?? '—'],
    ['Uploaded by', doc.uploaded_by ?? '—'],
    ['Trained at', doc.trained_at ? new Date(doc.trained_at).toLocaleString() : '—'],
  ];

  const isHttp = doc.source_reference && /^https?:\/\//i.test(doc.source_reference);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <PremiumButton size="sm" variant="ghost" leftIcon={<ArrowLeft className="w-4 h-4" />} onClick={() => navigate('/knowledge')}>
            Back to Knowledge Base
          </PremiumButton>
          <div className="h-4 w-px bg-white/[0.1]" />
          <div className="min-w-0">
            <h2 className="text-base font-bold text-white truncate">{doc.title}</h2>
            <div className="text-[11px] text-neutral-400 font-mono">
              Category: {doc.category} &bull; Version: {doc.version}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <KnowledgeStatusBadge status={doc.status} progress={doc.training_progress} />
          {canEdit && !isTraining(doc) && (
            <PremiumButton
              size="sm"
              variant={doc.status === 'INDEXED' ? 'outline' : 'primary'}
              isLoading={train.isPending}
              onClick={() => train.mutate()}
              leftIcon={doc.status === 'INDEXED' ? <RefreshCw className="w-3.5 h-3.5" /> : <GraduationCap className="w-3.5 h-3.5" />}
            >
              {doc.status === 'INDEXED' ? 'Retrain' : doc.status === 'FAILED' ? 'Retry training' : 'Start training'}
            </PremiumButton>
          )}
          {doc.status === 'INDEXED' && doc.entity_count > 0 && (
            <PremiumButton
              size="sm"
              variant="outline"
              leftIcon={<Network className="w-3.5 h-3.5" />}
              onClick={() => navigate(`/knowledge/graph?doc=${doc.id}`)}
            >
              View in graph
            </PremiumButton>
          )}
          {isHttp && (
            <a
              href={doc.source_reference!}
              target="_blank"
              rel="noreferrer noopener"
              className="text-xs text-indigo-400 hover:text-indigo-300 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500/10 border border-indigo-500/30 font-medium"
            >
              <span>Source</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      </div>
      {train.isError && <p className="text-xs text-red-300">{(train.error as Error).message}</p>}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <PremiumCard className="lg:col-span-2">
          <PremiumCardHeader>
            <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">RAG pipeline status</h3>
            <span className="text-[10px] font-mono text-neutral-500">index {doc.faiss_index_version}</span>
          </PremiumCardHeader>
          <PremiumCardBody>
            {doc.status === 'DRAFT' ? (
              <p className="text-xs text-neutral-400">
                Saved as a draft: text is extracted but no chunks, embeddings or graph nodes exist yet. Agents cannot retrieve it
                until it is trained.
              </p>
            ) : (
              <TrainingStepper doc={doc} />
            )}
            {doc.status !== 'DRAFT' && (
              <div className="mt-4">
                <DocumentPipeline documentId={doc.id} />
              </div>
            )}
          </PremiumCardBody>
        </PremiumCard>
        <PremiumCard>
          <PremiumCardBody>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
              {meta.map(([label, value]) => (
                <React.Fragment key={label}>
                  <dt className="text-[10px] uppercase tracking-wider text-neutral-500 font-mono">{label}</dt>
                  <dd className="text-[11px] text-neutral-200 font-mono break-all">{value}</dd>
                </React.Fragment>
              ))}
            </dl>
          </PremiumCardBody>
        </PremiumCard>
      </div>

      <PremiumCard>
        <PremiumCardHeader>
          <div role="tablist" aria-label="Document views" className="flex gap-1">
            {(
              [
                { key: 'content', label: 'Extracted text', icon: BookOpen },
                { key: 'chunks', label: `Chunks${indexed ? ` (${doc.chunk_count})` : ''}`, icon: Boxes },
                { key: 'graph', label: `Knowledge graph${indexed ? ` (${doc.entity_count})` : ''}`, icon: Network },
              ] as const
            ).map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
                className={clsx(
                  'flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs transition-colors',
                  tab === key ? 'bg-indigo-600 text-white' : 'text-neutral-400 hover:text-white hover:bg-white/[0.04]'
                )}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>
        </PremiumCardHeader>
        <PremiumCardBody>
          {tab === 'content' && (
            <div className="p-6 rounded-xl bg-[#090B10] border border-white/[0.06] text-xs font-mono text-neutral-300 whitespace-pre-wrap leading-relaxed max-h-[70vh] overflow-auto">
              {doc.content}
            </div>
          )}

          {tab === 'chunks' &&
            (chunksLoading ? (
              <SkeletonLoader className="h-40 w-full" />
            ) : !chunks?.length ? (
              <p className="text-xs text-neutral-400">No chunks yet — train this document to create them.</p>
            ) : (
              <ol className="space-y-3">
                {chunks.map((c) => (
                  <li key={c.id} className="p-3 rounded-lg bg-[#090B10] border border-white/[0.06]">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5 text-[10px] font-mono text-neutral-500">
                      <span>
                        #{c.chunk_order + 1}
                        {c.heading ? ` · ${c.heading}` : ''}
                      </span>
                      <span>
                        {c.token_count} tokens · {c.has_embedding ? `embedded (${c.embedding_model?.split('/').pop()})` : 'no embedding'}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-300 whitespace-pre-wrap leading-relaxed">{c.content}</p>
                  </li>
                ))}
              </ol>
            ))}

          {tab === 'graph' &&
            (graphLoading ? (
              <SkeletonLoader className="h-40 w-full" />
            ) : !graph?.total_entities ? (
              <p className="text-xs text-neutral-400">No graph nodes yet — train this document to extract entities.</p>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div>
                  <h4 className="text-[11px] font-mono uppercase tracking-wider text-neutral-400 mb-2">
                    Entities ({graph.total_entities})
                  </h4>
                  <ul className="space-y-1.5 max-h-[60vh] overflow-auto pr-1">
                    {graph.entities.map((e) => (
                      <li key={e.id} className="p-2 rounded-lg bg-[#090B10] border border-white/[0.06]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs text-white font-medium">{e.name}</span>
                          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-indigo-500/10 border border-indigo-500/30 text-indigo-300">
                            {e.entity_type}
                          </span>
                        </div>
                        <p className="text-[11px] text-neutral-400 line-clamp-2 mt-0.5">{e.description}</p>
                        <p className="text-[10px] text-neutral-600 font-mono mt-0.5">
                          {e.chunk_count} chunks · {e.document_count} documents
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h4 className="text-[11px] font-mono uppercase tracking-wider text-neutral-400 mb-2">
                    Relationships ({graph.total_relations})
                  </h4>
                  <ul className="space-y-1.5 max-h-[60vh] overflow-auto pr-1">
                    {graph.relations.map((r) => (
                      <li key={r.id} className="p-2 rounded-lg bg-[#090B10] border border-white/[0.06]">
                        <div className="text-xs text-white">
                          {r.src_name} <span className="text-neutral-500">↔</span> {r.tgt_name}
                          <span className="ml-2 text-[10px] font-mono text-neutral-500">w={r.weight}</span>
                        </div>
                        <div className="text-[10px] font-mono text-fuchsia-300/80">{r.keywords}</div>
                        <p className="text-[11px] text-neutral-400 line-clamp-2 mt-0.5">{r.description}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ))}
        </PremiumCardBody>
      </PremiumCard>
    </div>
  );
};
