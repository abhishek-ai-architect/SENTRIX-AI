import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ColumnDef } from '@tanstack/react-table';
import { AlertOctagon, ArrowRight, Eye, Filter, RefreshCw, Sparkles } from 'lucide-react';
import { DataPagination } from '@/components/tables/DataPagination';
import { DataTable } from '@/components/tables/DataTable';
import { PremiumButton } from '@/components/ui/PremiumButton';
import { DeleteAllButton } from '@/components/ui/DeleteAllButton';
import { SearchInput } from '@/components/ui/SearchInput';
import { SeverityBadge } from '@/components/ui/SeverityBadge';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { api } from '@/services/api/apiClient';
import { Incident } from '@/types';

export const IncidentsPage: React.FC = () => {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [severityFilter, setSeverityFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['incidents', page, pageSize, severityFilter, statusFilter, search],
    queryFn: () =>
      api.getIncidents({
        page,
        page_size: pageSize,
        severity: severityFilter || undefined,
        status: statusFilter || undefined,
        search: search || undefined,
      }),
  });

  const columns = useMemo<ColumnDef<Incident>[]>(
    () => [
      {
        accessorKey: 'id',
        header: 'Incident ID',
        cell: ({ row }) => (
          <span className="font-mono font-semibold text-indigo-400">
            {row.original.id}
          </span>
        ),
      },
      {
        accessorKey: 'severity',
        header: 'Severity',
        cell: ({ row }) => <SeverityBadge severity={row.original.severity} size="sm" />,
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => <StatusBadge status={row.original.status} size="sm" />,
      },
      {
        accessorKey: 'title',
        header: 'Title & Summary',
        cell: ({ row }) => (
          <div className="max-w-md truncate">
            <span className="font-medium text-neutral-200">{row.original.title}</span>
            <div className="text-[11px] text-neutral-500 font-mono truncate">
              {row.original.attack_category} {row.original.mitre_technique ? `(${row.original.mitre_technique})` : ''}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'event_count',
        header: 'Events',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-neutral-300 bg-white/[0.04] px-2 py-0.5 rounded border border-white/[0.06]">
            {row.original.event_count} events
          </span>
        ),
      },
      {
        accessorKey: 'source_ip',
        header: 'Target Indicator',
        cell: ({ row }) => (
          <span className="font-mono text-[11px] text-neutral-400">
            {row.original.source_ip || 'N/A'}
          </span>
        ),
      },
      {
        accessorKey: 'human_approved',
        header: 'Mitigation Plan',
        cell: ({ row }) =>
          row.original.human_approved ? (
            <span className="text-[11px] font-medium text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/30">
              Approved
            </span>
          ) : (
            <span className="text-[11px] text-neutral-500">Unapproved</span>
          ),
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }) => (
          <div className="flex items-center justify-end gap-2">
            <PremiumButton
              size="sm"
              variant="ghost"
              leftIcon={<Eye className="w-3.5 h-3.5" />}
              onClick={(e) => {
                e.stopPropagation();
                navigate(`/incidents/${row.original.id}`);
              }}
            >
              Details
            </PremiumButton>
          </div>
        ),
      },
    ],
    [navigate]
  );

  return (
    <div className="space-y-4">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <AlertOctagon className="w-5 h-5 text-indigo-400" />
            <h2 className="text-lg font-bold text-white">Incident Management</h2>
          </div>
          <p className="text-xs text-neutral-400 mt-0.5">
            Correlated threat dossiers, triage classifications, and human-in-the-loop mitigation workflows.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <DeleteAllButton
            noun="incidents"
            description="Every incident is permanently deleted from the database, with its event links and the agent runs that investigated it. Security events are kept, and reports keep their text but lose the incident link. Learned detections keep the verdicts already recorded."
            onDelete={() => api.deleteAllIncidents()}
            summarize={(c) => `${c.incidents ?? 0} incidents, ${c.incident_links ?? 0} event links and ${c.agent_runs ?? 0} agent runs removed.`}
            invalidate={['incidents', 'incident', 'incidentEvents', 'incidentInvestigation', 'agentRuns', 'agentRunDetail', 'dashboardMetrics']}
          />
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

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-[#12151E] border border-white/[0.06]">
        <SearchInput
          value={search}
          onChange={(val) => {
            setSearch(val);
            setPage(1);
          }}
          placeholder="Search incidents by ID, title, or host..."
        />

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-neutral-500" />
            <select
              value={severityFilter}
              onChange={(e) => {
                setSeverityFilter(e.target.value);
                setPage(1);
              }}
              className="bg-[#181D29] border border-white/[0.08] text-xs text-neutral-300 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-indigo-500"
            >
              <option value="">All Severities</option>
              <option value="CRITICAL">Critical</option>
              <option value="HIGH">High</option>
              <option value="MEDIUM">Medium</option>
              <option value="LOW">Low</option>
            </select>
          </div>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="bg-[#181D29] border border-white/[0.08] text-xs text-neutral-300 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-indigo-500"
          >
            <option value="">All Statuses</option>
            <option value="NEW">New</option>
            <option value="TRIAGED">Triaged</option>
            <option value="INVESTIGATING">Investigating</option>
            <option value="CONTAINED">Contained</option>
            <option value="RESOLVED">Resolved</option>
            <option value="CLOSED">Closed</option>
          </select>
        </div>
      </div>

      {/* DataTable */}
      <DataTable
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        onRowClick={(inc) => navigate(`/incidents/${inc.id}`)}
        emptyTitle="No incidents found"
        emptyDescription="No incidents currently match the filter criteria."
      />

      {/* Pagination */}
      {data && (
        <DataPagination
          currentPage={data.page}
          totalPages={data.total_pages}
          totalItems={data.total}
          pageSize={data.page_size}
          onPageChange={setPage}
          onPageSizeChange={(newSize) => {
            setPageSize(newSize);
            setPage(1);
          }}
        />
      )}
    </div>
  );
};

