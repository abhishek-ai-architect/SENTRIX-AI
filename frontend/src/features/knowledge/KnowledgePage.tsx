import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  BookOpen,
  Boxes,
  ChevronDown,
  Cpu,
  ExternalLink,
  FileText,
  Filter,
  GraduationCap,
  Library,
  Network,
  Plus,
  Radar,
  Share2,
  Trash2,
} from 'lucide-react';
import { clsx } from 'clsx';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { PremiumButton } from '@/components/ui/PremiumButton';
import {
  PremiumCard,
  PremiumCardBody,
  PremiumCardFooter,
  PremiumCardHeader,
} from '@/components/ui/PremiumCard';
import { SearchInput } from '@/components/ui/SearchInput';
import { SkeletonLoader } from '@/components/ui/SkeletonLoader';
import { api } from '@/services/api/apiClient';
import { useAuthStore } from '@/stores/authStore';
import { KnowledgeDocument, KnowledgeStatus, KnowledgeWipeResult } from '@/types';
import { RetrievalPlayground } from './components/RetrievalPlayground';
import { KnowledgeStatusBadge, TrainingBar } from './components/TrainingProgress';
import { StopTrainingButton } from './components/StopTrainingButton';
import { UploadKnowledgeModal } from './components/UploadKnowledgeModal';
import { KNOWLEDGE_CATEGORIES, STATUS_META, canTrain, formatNumber, isTraining } from './knowledgeUi';

const STATUS_FILTERS: ('' | KnowledgeStatus)[] = ['', 'INDEXED', 'DRAFT', 'PROCESSING', 'QUEUED', 'FAILED'];

export const KnowledgePage: React.FC = () => {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const canEdit = user?.role === 'admin' || user?.role === 'analyst';
  const [selectedCategory, setSelectedCategory] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | KnowledgeStatus>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [playgroundOpen, setPlaygroundOpen] = useState(false);
  const [toDelete, setToDelete] = useState<KnowledgeDocument | null>(null);
  const [wipeOpen, setWipeOpen] = useState(false);
  const [wipeConfirm, setWipeConfirm] = useState('');
  const [wiped, setWiped] = useState<KnowledgeWipeResult | null>(null);
  const isAdmin = user?.role === 'admin';

  const { data: documents = [], isLoading } = useQuery({
    queryKey: ['knowledgeDocs', selectedCategory],
    queryFn: () => api.getKnowledgeDocs(selectedCategory || undefined),
    // Poll while anything is training so progress bars move live.
    refetchInterval: (q) =>
      (q.state.data as KnowledgeDocument[] | undefined)?.some(isTraining) ? 1500 : false,
  });

  const anyTraining = documents.some(isTraining);
  const { data: stats } = useQuery({
    queryKey: ['knowledgeStats'],
    queryFn: () => api.getKnowledgeStats(),
    refetchInterval: anyTraining ? 3000 : false,
  });

  const train = useMutation({
    mutationFn: (id: string) => api.trainKnowledgeDocument(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['knowledgeDocs'] }),
  });
  const invalidateKnowledge = () => {
    ['knowledgeDocs', 'knowledgeStats', 'learningSummary', 'learnedPatterns', 'graphExplore'].forEach((key) =>
      queryClient.invalidateQueries({ queryKey: [key] })
    );
  };
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteKnowledgeDocument(id),
    onSuccess: () => {
      setToDelete(null);
      invalidateKnowledge();
    },
  });
  const wipe = useMutation({
    mutationFn: () => api.deleteAllKnowledge(),
    onSuccess: (result) => {
      setWipeOpen(false);
      setWipeConfirm('');
      setWiped(result);
      invalidateKnowledge();
    },
  });
  const canDelete = (doc: KnowledgeDocument) =>
    canEdit && !isTraining(doc) && (isAdmin || (doc.source_type !== 'SEEDED' && doc.uploaded_by === user?.username));

  const filteredDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return documents.filter((doc) => {
      if (statusFilter && doc.status !== statusFilter) return false;
      if (!q) return true;
      return (
        doc.title.toLowerCase().includes(q) ||
        doc.category.toLowerCase().includes(q) ||
        doc.content_preview.toLowerCase().includes(q) ||
        (doc.original_filename ?? '').toLowerCase().includes(q)
      );
    });
  }, [documents, searchQuery, statusFilter]);

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    documents.forEach((d) => (counts[d.status] = (counts[d.status] ?? 0) + 1));
    return counts;
  }, [documents]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Library className="w-5 h-5 text-indigo-400" />
            <h2 className="text-lg font-bold text-white">RAG Cybersecurity Knowledge Base</h2>
          </div>
          <p className="text-xs text-neutral-400 mt-0.5">
            Upload research and findings, then train them into graph-augmented retrieval (LightRAG architecture) used by the
            SOC agents.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/knowledge/graph"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-indigo-300 bg-indigo-500/10 border border-indigo-500/30 hover:bg-indigo-500/20 transition-colors"
          >
            <Network className="w-4 h-4" />
            Explore graph
          </Link>
          <Link
            to="/knowledge/detections"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 hover:bg-emerald-500/20 transition-colors"
          >
            <Radar className="w-4 h-4" />
            Learned detections
          </Link>
          {isAdmin && documents.length > 0 && (
            <button
              type="button"
              onClick={() => setWipeOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-red-300 bg-red-500/10 border border-red-500/30 hover:bg-red-500/20 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
              Delete all
            </button>
          )}
          {canEdit && (
            <PremiumButton leftIcon={<Plus className="w-4 h-4" />} onClick={() => setUploadOpen(true)}>
              Add knowledge
            </PremiumButton>
          )}
        </div>
      </div>

      {/* Pipeline stats */}
      {wiped && (
        <div role="status" className="flex items-start justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
          <span>
            Knowledge base cleared: {wiped.documents} documents, {formatNumber(wiped.chunks)} chunks with their embeddings,{' '}
            {formatNumber(wiped.entities)} graph nodes, {formatNumber(wiped.relations)} relationships and{' '}
            {formatNumber(wiped.patterns)} learned patterns were deleted from the database and the retrieval index.
          </span>
          <button type="button" onClick={() => setWiped(null)} className="text-emerald-300 hover:text-white" aria-label="Dismiss">
            ×
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Trained documents', value: stats?.documents_by_status?.INDEXED, icon: GraduationCap, tone: 'text-emerald-300' },
          { label: 'Vector chunks', value: stats?.chunks, icon: Boxes, tone: 'text-sky-300' },
          { label: 'Graph nodes', value: stats?.entities, icon: Network, tone: 'text-indigo-300' },
          { label: 'Relationships', value: stats?.relations, icon: Share2, tone: 'text-fuchsia-300' },
          { label: 'Learned detections', value: stats?.patterns, icon: Radar, tone: 'text-emerald-300', to: '/knowledge/detections' },
        ].map(({ label, value, icon: Icon, tone, to }) => {
          const body = (
            <>
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-neutral-500 font-mono">
                <Icon className="w-3.5 h-3.5" />
                {label}
              </div>
              <div className={clsx('text-xl font-semibold font-mono mt-1', tone)}>{formatNumber(value)}</div>
            </>
          );
          return to ? (
            <Link key={label} to={to} className="p-3 rounded-xl bg-[#12151E] border border-white/[0.06] hover:border-emerald-500/40 transition-colors">
              {body}
            </Link>
          ) : (
            <div key={label} className="p-3 rounded-xl bg-[#12151E] border border-white/[0.06]">
              {body}
            </div>
          );
        })}
        <div className="p-3 rounded-xl bg-[#12151E] border border-white/[0.06]">
          <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-neutral-500 font-mono">
            <Cpu className="w-3.5 h-3.5" />
            Embedding model
          </div>
          <div className="text-[11px] text-white font-mono mt-1 break-all" title={stats?.embedding_model}>
            {stats?.embedding_model?.split('/').pop() ?? '—'}
          </div>
          <div className="text-[10px] text-neutral-500 font-mono">
            {stats ? `${stats.embedding_dimension}-dim · ${stats.chunk_token_size}/${stats.chunk_overlap_tokens} tok` : ''}
            {stats?.embedding_backend === 'hash-fallback' && <span className="text-amber-400"> · fallback</span>}
          </div>
        </div>
      </div>

      {/* Retrieval playground */}
      <div className="rounded-xl bg-[#12151E] border border-white/[0.06]">
        <button
          type="button"
          onClick={() => setPlaygroundOpen((v) => !v)}
          aria-expanded={playgroundOpen}
          className="w-full flex items-center justify-between px-4 py-3 text-left"
        >
          <span className="flex items-center gap-2 text-sm font-semibold text-white">
            <Network className="w-4 h-4 text-fuchsia-400" />
            Test retrieval
            <span className="text-[11px] font-normal text-neutral-500">See exactly what the agents will retrieve</span>
          </span>
          <ChevronDown className={clsx('w-4 h-4 text-neutral-400 transition-transform', playgroundOpen && 'rotate-180')} />
        </button>
        {playgroundOpen && (
          <div className="px-4 pb-4">
            <RetrievalPlayground />
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-[#12151E] border border-white/[0.06]">
        <SearchInput value={searchQuery} onChange={setSearchQuery} placeholder="Filter by title, file name or content..." />
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by training status">
            {STATUS_FILTERS.map((s) => (
              <button
                key={s || 'all'}
                type="button"
                onClick={() => setStatusFilter(s)}
                aria-pressed={statusFilter === s}
                className={clsx(
                  'px-2.5 py-1 rounded-md text-[11px] border transition-colors',
                  statusFilter === s
                    ? 'bg-indigo-600 border-indigo-500 text-white'
                    : 'border-white/[0.08] text-neutral-400 hover:text-white'
                )}
              >
                {s ? STATUS_META[s].label : 'All'}
                <span className="ml-1 font-mono opacity-70">{s ? statusCounts[s] ?? 0 : documents.length}</span>
              </button>
            ))}
          </div>
          <Filter className="w-4 h-4 text-neutral-500" />
          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            aria-label="Filter by category"
            className="bg-[#181D29] border border-white/[0.08] text-xs text-neutral-300 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-indigo-500"
          >
            <option value="">All Categories</option>
            {KNOWLEDGE_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Documents */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="p-5 bg-[#12151E] border border-white/[0.06] rounded-xl space-y-3">
              <SkeletonLoader className="h-5 w-3/4" />
              <SkeletonLoader className="h-16 w-full" />
              <SkeletonLoader className="h-4 w-1/2" />
            </div>
          ))}
        </div>
      ) : filteredDocs.length === 0 ? (
        <div className="p-10 text-center rounded-xl bg-[#12151E] border border-white/[0.06]">
          <FileText className="w-8 h-8 mx-auto text-neutral-600 mb-2" />
          <p className="text-sm text-neutral-300">No documents match these filters.</p>
          {canEdit && (
            <PremiumButton className="mt-3" size="sm" onClick={() => setUploadOpen(true)} leftIcon={<Plus className="w-4 h-4" />}>
              Add knowledge
            </PremiumButton>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredDocs.map((doc) => (
            <PremiumCard key={doc.id} className="flex flex-col justify-between">
              <div>
                <PremiumCardHeader>
                  <div className="flex items-center gap-2 min-w-0">
                    <BookOpen className="w-4 h-4 text-indigo-400 shrink-0" />
                    <span className="text-[10px] font-mono uppercase text-indigo-400 tracking-wider truncate">
                      {doc.category.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <KnowledgeStatusBadge status={doc.status} progress={doc.training_progress} />
                </PremiumCardHeader>
                <PremiumCardBody>
                  <h3 className="text-sm font-semibold text-white mb-1 leading-snug">{doc.title}</h3>
                  <div className="text-[10px] font-mono text-neutral-500 mb-2">
                    {doc.source_type}
                    {doc.original_filename ? ` · ${doc.original_filename}` : ''} · {formatNumber(doc.token_count)} tokens
                  </div>
                  {isTraining(doc) ? (
                    <TrainingBar doc={doc} />
                  ) : (
                    <p className="text-xs text-neutral-400 line-clamp-3 leading-relaxed">{doc.content_preview}</p>
                  )}
                  {doc.status === 'FAILED' && doc.training_error && (
                    <p className="mt-2 text-[11px] text-red-300 line-clamp-2" title={doc.training_error}>
                      {doc.training_error}
                    </p>
                  )}
                </PremiumCardBody>
              </div>
              <PremiumCardFooter>
                <span className="text-[10px] font-mono text-neutral-500">
                  {doc.status === 'INDEXED'
                    ? `${doc.chunk_count} chunks · ${doc.entity_count} nodes · ${doc.pattern_count ?? 0} detections`
                    : doc.status === 'DRAFT'
                      ? 'Not embedded'
                      : STATUS_META[doc.status].label}
                </span>
                <div className="flex items-center gap-1">
                  {canEdit && isTraining(doc) && (isAdmin || doc.uploaded_by === user?.username) && (
                    <StopTrainingButton documentId={doc.id} title={doc.title} />
                  )}
                  {canEdit && (doc.status === 'DRAFT' || doc.status === 'FAILED') && (
                    <PremiumButton
                      size="sm"
                      variant="outline"
                      isLoading={train.isPending && train.variables === doc.id}
                      disabled={!canTrain(doc)}
                      onClick={() => train.mutate(doc.id)}
                      leftIcon={<GraduationCap className="w-3.5 h-3.5" />}
                    >
                      {doc.status === 'FAILED' ? 'Retry' : 'Train'}
                    </PremiumButton>
                  )}
                  {canDelete(doc) && (
                      <button
                        type="button"
                        onClick={() => setToDelete(doc)}
                        aria-label={`Delete ${doc.title}`}
                        className="p-1.5 rounded-md text-neutral-500 hover:text-red-300 hover:bg-red-500/10"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  <Link
                    to={`/knowledge/${doc.id}`}
                    className="text-xs text-indigo-400 hover:text-indigo-300 font-medium inline-flex items-center gap-1 transition-colors px-1.5"
                  >
                    <span>Open</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </PremiumCardFooter>
            </PremiumCard>
          ))}
        </div>
      )}

      {train.isError && (
        <p role="alert" className="text-xs text-red-300">
          {(train.error as Error).message}
        </p>
      )}

      <UploadKnowledgeModal isOpen={uploadOpen} onClose={() => setUploadOpen(false)} maxUploadMb={stats?.max_upload_mb} />
      <ConfirmDialog
        isOpen={!!toDelete}
        onClose={() => setToDelete(null)}
        onConfirm={() => {
          if (toDelete) remove.mutate(toDelete.id);
        }}
        isLoading={remove.isPending}
        isDestructive
        title="Delete knowledge document?"
        description={`“${toDelete?.title ?? ''}” and its chunks, embeddings, graph contributions and learned detection patterns will be permanently removed.`}
        confirmLabel="Delete document"
      />
      <ConfirmDialog
        isOpen={wipeOpen}
        onClose={() => {
          setWipeOpen(false);
          setWipeConfirm('');
        }}
        onConfirm={() => wipe.mutate()}
        isLoading={wipe.isPending}
        confirmDisabled={wipeConfirm !== 'DELETE ALL'}
        isDestructive
        title="Delete the entire knowledge base?"
        description={`All ${stats?.documents_total ?? documents.length} documents, their chunks and embeddings, every graph node and relationship, and every pattern learned from them will be permanently deleted. Agents fall back to no grounding until new knowledge is trained.`}
        confirmLabel="Delete everything"
      >
        <label className="block text-[11px] text-neutral-400">
          Type <span className="font-mono text-red-300">DELETE ALL</span> to confirm
          <input
            value={wipeConfirm}
            onChange={(e) => setWipeConfirm(e.target.value)}
            aria-label="Type DELETE ALL to confirm"
            autoComplete="off"
            className="mt-1.5 w-full rounded-lg bg-[#0E1118] border border-white/[0.1] px-2.5 py-1.5 font-mono text-xs text-white focus:outline-none focus:border-red-500"
          />
        </label>
        {wipe.isError && (
          <p role="alert" className="mt-2 text-[11px] text-red-300">
            {(wipe.error as Error).message}
          </p>
        )}
      </ConfirmDialog>
    </div>
  );
};
