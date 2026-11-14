import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, BookOpen, ExternalLink, Library, ShieldCheck } from 'lucide-react';
import { ErrorState } from '@/components/ui/ErrorState';
import { PremiumButton } from '@/components/ui/PremiumButton';
import {
  PremiumCard,
  PremiumCardBody,
  PremiumCardHeader,
} from '@/components/ui/PremiumCard';
import { SkeletonLoader } from '@/components/ui/SkeletonLoader';
import { api } from '@/services/api/apiClient';

export const KnowledgeDetailPage: React.FC = () => {
  const { documentId } = useParams<{ documentId: string }>();
  const navigate = useNavigate();

  const { data: doc, isLoading, error } = useQuery({
    queryKey: ['knowledgeDoc', documentId],
    queryFn: () => api.getKnowledgeDoc(documentId!),
    enabled: !!documentId,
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

  return (
    <div className="space-y-6">
      {/* Top Navigation */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <PremiumButton
            size="sm"
            variant="ghost"
            leftIcon={<ArrowLeft className="w-4 h-4" />}
            onClick={() => navigate('/knowledge')}
          >
            Back to Knowledge Base
          </PremiumButton>
          <div className="h-4 w-px bg-white/[0.1]" />
          <div>
            <h2 className="text-base font-bold text-white">{doc.title}</h2>
            <div className="text-[11px] text-neutral-400 font-mono">
              Category: {doc.category} &bull; Version: {doc.version}
            </div>
          </div>
        </div>

        {doc.source_reference && (
          <a
            href={doc.source_reference}
            target="_blank"
            rel="noreferrer"
            className="text-xs text-indigo-400 hover:text-indigo-300 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500/10 border border-indigo-500/30 font-medium"
          >
            <span>Official External Reference</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        )}
      </div>

      {/* Main Content Card */}
      <PremiumCard>
        <PremiumCardHeader>
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-indigo-400" />
            <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">
              Full Knowledge Document Text & Vectors
            </h3>
          </div>
          <span className="text-xs font-mono text-emerald-400 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Indexed in FAISS (v{doc.faiss_index_version})</span>
          </span>
        </PremiumCardHeader>
        <PremiumCardBody>
          <div className="p-6 rounded-xl bg-[#090B10] border border-white/[0.06] text-xs font-mono text-neutral-300 whitespace-pre-wrap leading-relaxed">
            {doc.content}
          </div>
        </PremiumCardBody>
      </PremiumCard>
    </div>
  );
};

