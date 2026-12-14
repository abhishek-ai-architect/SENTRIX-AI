import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ColumnDef } from '@tanstack/react-table';
import { CheckCircle2, Clock, Eye, RefreshCw, Workflow, XCircle } from 'lucide-react';
import { DataPagination } from '@/components/tables/DataPagination';
import { DataTable } from '@/components/tables/DataTable';
import { PremiumButton } from '@/components/ui/PremiumButton';
import { DeleteAllButton } from '@/components/ui/DeleteAllButton';
import { api } from '@/services/api/apiClient';
import { AgentRun } from '@/types';

export const AgentsPage: React.FC = () => {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [statusFilter, setStatusFilter] = useState('');

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['agentRuns', page, pageSize, statusFilter],
    queryFn: () => api.getAgentRuns(page, pageSize, statusFilter || undefined),
    refetchInterval: 10000,
  });

  const columns = useMemo<ColumnDef<AgentRun>[]>(
    () => [
      {
        accessorKey: 'id',
        header: 'Execution Run ID',
        cell: ({ row }) => (
          <span className="font-mono text-indigo-400 font-semibold">{row.original.id}</span>
        ),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => {
          const status = row.original.status;
          if (status === 'COMPLETED') {
            return (
              <span className="inline-flex items-center gap-1.5 text-xs text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/30">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Completed</span>
              </span>
            );
          }
          if (status === 'RUNNING') {
            return (
              <span className="inline-flex items-center gap-1.5 text-xs text-cyan-400 bg-cyan-500/10 px-2 py-0.5 rounded border border-cyan-500/30 animate-pulse">
                <Clock className="w-3.5 h-3.5" />
                <span>Running</span>
              </span>
            );
          }
          return (
            <span className="inline-flex items-center gap-1.5 text-xs text-red-400 bg-red-500/10 px-2 py-0.5 rounded border border-red-500/30">
              <XCircle className="w-3.5 h-3.5" />
              <span>Failed</span>
            </span>
          );
        },
      },
      {
        accessorKey: 'agent_type',
        header: 'Agent Graph Workflow',
        cell: ({ row }) => (
          <div className="font-medium text-neutral-200">
            {row.original.agent_type}
            {row.original.incident_id && (
              <span className="ml-2 font-mono text-[11px] text-neutral-500">
                Target: {row.original.incident_id}
              </span>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'model_used',
        header: 'AI Model',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-neutral-400 bg-white/[0.04] px-2 py-0.5 rounded border border-white/[0.06]">
            {row.original.model_used}
          </span>
        ),
      },
      {
        accessorKey: 'execution_time_ms',
        header: 'Latency',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-neutral-300">
            {row.original.execution_time_ms ? `${row.original.execution_time_ms} ms` : 'In progress'}
          </span>
        ),
      },
      {
        accessorKey: 'created_at',
        header: 'Started At',
        cell: ({ row }) => (
          <span className="font-mono text-[11px] text-neutral-500">
            {new Date(row.original.created_at).toLocaleTimeString()}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }) => (
          <div className="flex justify-end">
            <PremiumButton
              size="sm"
              variant="ghost"
              leftIcon={<Eye className="w-3.5 h-3.5" />}
              onClick={(e) => {
                e.stopPropagation();
                navigate(`/agents/${row.original.id}`);
              }}
            >
              Telemetry
            </PremiumButton>
          </div>
        ),
      },
    ],
    [navigate]
  );

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Workflow className="w-5 h-5 text-indigo-400" />
            <h2 className="text-lg font-bold text-white">LangGraph Agent Execution Monitor</h2>
          </div>
          <p className="text-xs text-neutral-400 mt-0.5">
            Real-time audit log of multi-agent triage, FAISS vector retrieval, and response recommendation runs.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <DeleteAllButton
            noun="agent runs"
            description="Every agent run (triage, investigation and response recommendation, with their inputs, outputs and tool calls) is permanently deleted from the database. Incidents keep their summaries and recommendations."
            onDelete={() => api.deleteAllAgentRuns()}
            summarize={(c) => `${c.agent_runs ?? 0} agent runs removed.`}
            invalidate={['agentRuns', 'agentRunDetail', 'dashboardMetrics']}
          />
          <PremiumButton
            size="sm"
            variant="secondary"
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={() => refetch()}
          >
            Refresh Runs
          </PremiumButton>
        </div>
      </div>

      {/* Table */}
      <DataTable
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        onRowClick={(run) => navigate(`/agents/${run.id}`)}
        emptyTitle="No agent runs recorded"
        emptyDescription="Execute an AI Investigation on an incident to record workflow runs."
      />

      {data && (
        <DataPagination
          currentPage={data.page}
          totalPages={data.total_pages}
          totalItems={data.total}
          pageSize={data.page_size}
          onPageChange={setPage}
          onPageSizeChange={(sz) => {
            setPageSize(sz);
            setPage(1);
          }}
        />
      )}
    </div>
  );
};

