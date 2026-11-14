import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { BookOpen, ExternalLink, Filter, Library, Search, ShieldCheck } from 'lucide-react';
import {
  PremiumCard,
  PremiumCardBody,
  PremiumCardFooter,
  PremiumCardHeader,
} from '@/components/ui/PremiumCard';
import { SearchInput } from '@/components/ui/SearchInput';
import { SkeletonLoader } from '@/components/ui/SkeletonLoader';
import { api } from '@/services/api/apiClient';
import { KnowledgeDocument } from '@/types';

export const KnowledgePage: React.FC = () => {
  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const { data: documents = [], isLoading } = useQuery({
    queryKey: ['knowledgeDocs', selectedCategory],
    queryFn: () => api.getKnowledgeDocs(selectedCategory || undefined),
  });

  const filteredDocs = documents.filter((doc) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return (
      doc.title.toLowerCase().includes(q) ||
      doc.category.toLowerCase().includes(q) ||
      doc.content.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Library className="w-5 h-5 text-indigo-400" />
            <h2 className="text-lg font-bold text-white">RAG Cybersecurity Knowledge Base</h2>
          </div>
          <p className="text-xs text-neutral-400 mt-0.5">
            Indexed defensive playbooks, NIST SP 800-61r2 standards, and MITRE ATT&CK techniques embedded in FAISS.
          </p>
        </div>

        <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-mono">
          <ShieldCheck className="w-4 h-4" />
          <span>FAISS Vector Index: v1 (Active)</span>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-[#12151E] border border-white/[0.06]">
        <SearchInput
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Semantic search playbooks and MITRE techniques..."
        />

        <div className="flex items-center gap-2">
          <Filter className="w-4 h-4 text-neutral-500" />
          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="bg-[#181D29] border border-white/[0.08] text-xs text-neutral-300 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-indigo-500"
          >
            <option value="">All Categories</option>
            <option value="MITRE_TECHNIQUE">MITRE Techniques</option>
            <option value="DEFENSIVE_PLAYBOOK">Defensive Playbooks</option>
            <option value="THREAT_INTEL">Threat Intelligence</option>
            <option value="INCIDENT_POLICY">Incident Policy</option>
          </select>
        </div>
      </div>

      {/* Documents Grid */}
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
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredDocs.map((doc) => (
            <PremiumCard key={doc.id} className="flex flex-col justify-between">
              <div>
                <PremiumCardHeader>
                  <div className="flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-indigo-400" />
                    <span className="text-[10px] font-mono uppercase text-indigo-400 tracking-wider">
                      {doc.category.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-neutral-500">v{doc.version}</span>
                </PremiumCardHeader>

                <PremiumCardBody>
                  <h3 className="text-sm font-semibold text-white mb-2 leading-snug">{doc.title}</h3>
                  <p className="text-xs text-neutral-400 line-clamp-3 leading-relaxed">
                    {doc.content}
                  </p>
                </PremiumCardBody>
              </div>

              <PremiumCardFooter>
                <span className="text-[10px] font-mono text-neutral-500">
                  {doc.chunk_count || 1} Embedded Vector Chunks
                </span>
                <Link
                  to={`/knowledge/${doc.id}`}
                  className="text-xs text-indigo-400 hover:text-indigo-300 font-medium inline-flex items-center gap-1 transition-colors"
                >
                  <span>View Full Playbook</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </Link>
              </PremiumCardFooter>
            </PremiumCard>
          ))}
        </div>
      )}
    </div>
  );
};

