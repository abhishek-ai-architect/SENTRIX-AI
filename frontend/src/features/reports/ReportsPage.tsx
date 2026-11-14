import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { Download, ExternalLink, FileText, Plus, RefreshCw, Shield } from 'lucide-react';
import {
  PremiumCard,
  PremiumCardBody,
  PremiumCardFooter,
  PremiumCardHeader,
} from '@/components/ui/PremiumCard';
import { PremiumButton } from '@/components/ui/PremiumButton';
import { SkeletonLoader } from '@/components/ui/SkeletonLoader';
import { api } from '@/services/api/apiClient';
import { Report } from '@/types';

export const ReportsPage: React.FC = () => {
  const navigate = useNavigate();

  const { data: reports = [], isLoading, refetch } = useQuery({
    queryKey: ['reportsList'],
    queryFn: () => api.getReports(),
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-indigo-400" />
            <h2 className="text-lg font-bold text-white">Incident & Audit Reports</h2>
          </div>
          <p className="text-xs text-neutral-400 mt-0.5">
            Executive briefs, NIST SP 800-61r2 incident summaries, and SOC audit records.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <PremiumButton
            size="sm"
            variant="secondary"
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={() => refetch()}
          >
            Refresh
          </PremiumButton>
        </div>
      </div>

      {/* Reports Grid */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="p-5 bg-[#12151E] border border-white/[0.06] rounded-xl space-y-3">
              <SkeletonLoader className="h-5 w-3/4" />
              <SkeletonLoader className="h-12 w-full" />
              <SkeletonLoader className="h-4 w-1/3" />
            </div>
          ))}
        </div>
      ) : reports.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {reports.map((rep) => (
            <PremiumCard key={rep.id} className="flex flex-col justify-between">
              <div>
                <PremiumCardHeader>
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-indigo-400" />
                    <span className="text-[10px] font-mono uppercase text-indigo-400">
                      {rep.report_type.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-neutral-500">
                    {new Date(rep.created_at).toLocaleDateString()}
                  </span>
                </PremiumCardHeader>

                <PremiumCardBody>
                  <h3 className="text-sm font-semibold text-white mb-2">{rep.title}</h3>
                  <div className="p-2.5 rounded-lg bg-black/30 border border-white/[0.04] text-[11px] font-mono text-neutral-400">
                    <div>Report ID: {rep.id}</div>
                    {rep.incident_id && <div>Incident Target: {rep.incident_id}</div>}
                  </div>
                </PremiumCardBody>
              </div>

              <PremiumCardFooter>
                <span className="text-[10px] font-mono text-neutral-500">Markdown Format</span>
                <Link
                  to={`/reports/${rep.id}`}
                  className="text-xs text-indigo-400 hover:text-indigo-300 font-medium inline-flex items-center gap-1 transition-colors"
                >
                  <span>Open Report</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </Link>
              </PremiumCardFooter>
            </PremiumCard>
          ))}
        </div>
      ) : (
        <PremiumCard className="p-12 text-center">
          <div className="w-12 h-12 rounded-xl bg-white/[0.04] flex items-center justify-center text-neutral-400 mx-auto mb-3 border border-white/[0.06]">
            <FileText className="w-6 h-6" />
          </div>
          <h3 className="text-sm font-semibold text-neutral-200">No Reports Generated Yet</h3>
          <p className="text-xs text-neutral-400 mt-1 mb-5 max-w-sm mx-auto">
            Navigate to any active incident dossier and click &ldquo;Generate Report&rdquo; to produce an audit brief.
          </p>
          <Link to="/incidents">
            <PremiumButton size="sm" variant="secondary">
              Browse Incidents
            </PremiumButton>
          </Link>
        </PremiumCard>
      )}
    </div>
  );
};

