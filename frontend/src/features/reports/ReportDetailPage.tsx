import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Copy, Download, FileText, Printer } from 'lucide-react';
import { ErrorState } from '@/components/ui/ErrorState';
import { PremiumButton } from '@/components/ui/PremiumButton';
import {
  PremiumCard,
  PremiumCardBody,
  PremiumCardHeader,
} from '@/components/ui/PremiumCard';
import { SkeletonLoader } from '@/components/ui/SkeletonLoader';
import { api } from '@/services/api/apiClient';
import { useNotificationStore } from '@/stores/notificationStore';

export const ReportDetailPage: React.FC = () => {
  const { reportId } = useParams<{ reportId: string }>();
  const navigate = useNavigate();
  const { addToast } = useNotificationStore();

  const { data: report, isLoading, error } = useQuery({
    queryKey: ['reportDetail', reportId],
    queryFn: () => api.getReport(reportId!),
    enabled: !!reportId,
  });

  const handleCopyMarkdown = () => {
    if (report?.markdown_content) {
      navigator.clipboard.writeText(report.markdown_content);
      addToast({
        type: 'success',
        title: 'Copied',
        message: 'Report markdown copied to clipboard.',
      });
    }
  };

  const handleDownload = () => {
    if (report?.markdown_content) {
      const blob = new Blob([report.markdown_content], { type: 'text/markdown' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${report.id}_${report.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.md`;
      a.click();
      URL.revokeObjectURL(url);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <SkeletonLoader className="h-8 w-48" />
        <SkeletonLoader className="h-64 w-full" />
      </div>
    );
  }

  if (error || !report) {
    return (
      <ErrorState
        title="Report Not Found"
        message={`Report ${reportId} could not be retrieved.`}
        onRetry={() => navigate('/reports')}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <PremiumButton
            size="sm"
            variant="ghost"
            leftIcon={<ArrowLeft className="w-4 h-4" />}
            onClick={() => navigate('/reports')}
          >
            Back to Reports
          </PremiumButton>
          <div className="h-4 w-px bg-white/[0.1]" />
          <div>
            <h2 className="text-base font-bold text-white">{report.title}</h2>
            <div className="text-[11px] text-neutral-400 font-mono">
              ID: {report.id} &bull; Date: {new Date(report.created_at).toLocaleString()}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <PremiumButton
            size="sm"
            variant="secondary"
            leftIcon={<Copy className="w-3.5 h-3.5" />}
            onClick={handleCopyMarkdown}
          >
            Copy Markdown
          </PremiumButton>
          <PremiumButton
            size="sm"
            variant="primary"
            leftIcon={<Download className="w-3.5 h-3.5" />}
            onClick={handleDownload}
          >
            Download .md
          </PremiumButton>
        </div>
      </div>

      {/* Report Render Card */}
      <PremiumCard>
        <PremiumCardHeader>
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-indigo-400" />
            <span className="text-xs font-semibold text-neutral-200">
              Markdown Report Preview
            </span>
          </div>
        </PremiumCardHeader>
        <PremiumCardBody>
          <div className="p-8 rounded-xl bg-[#090B10] border border-white/[0.06] text-xs font-mono text-neutral-200 whitespace-pre-wrap leading-relaxed max-w-4xl mx-auto shadow-inner">
            {report.markdown_content}
          </div>
        </PremiumCardBody>
      </PremiumCard>
    </div>
  );
};

