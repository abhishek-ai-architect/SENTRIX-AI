import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ColumnDef } from '@tanstack/react-table';
import { Filter, Radio, RefreshCw } from 'lucide-react';
import { DataPagination } from '@/components/tables/DataPagination';
import { DataTable } from '@/components/tables/DataTable';
import { PremiumButton } from '@/components/ui/PremiumButton';
import { DeleteAllButton } from '@/components/ui/DeleteAllButton';
import { SearchInput } from '@/components/ui/SearchInput';
import { SeverityBadge } from '@/components/ui/SeverityBadge';
import { api } from '@/services/api/apiClient';
import { SecurityEvent } from '@/types';

export const EventsPage: React.FC = () => {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [severityFilter, setSeverityFilter] = useState<string>('');
  const [search, setSearch] = useState<string>('');

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['securityEvents', page, pageSize, severityFilter, search],
    queryFn: () =>
      api.getEvents({
        page,
        page_size: pageSize,
        severity: severityFilter || undefined,
        search: search || undefined,
      }),
  });

  const columns = useMemo<ColumnDef<SecurityEvent>[]>(
    () => [
      {
        accessorKey: 'timestamp',
        header: 'Timestamp',
        cell: ({ row }) => (
          <span className="font-mono text-neutral-400 text-[11px]">
            {new Date(row.original.timestamp).toLocaleString()}
          </span>
        ),
      },
      {
        accessorKey: 'severity',
        header: 'Severity',
        cell: ({ row }) => <SeverityBadge severity={row.original.severity} size="sm" />,
      },
      {
        accessorKey: 'signature_name',
        header: 'Signature / Threat Name',
        cell: ({ row }) => (
          <div className="font-semibold text-neutral-200">
            {row.original.signature_name}
            {row.original.mitre_technique_id && (
              <span className="ml-2 font-mono text-[10px] text-neutral-500 bg-white/[0.04] px-1 py-0.5 rounded border border-white/[0.06]">
                {row.original.mitre_technique_id}
              </span>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'event_type',
        header: 'Type',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-indigo-400 bg-indigo-500/10 px-2 py-0.5 rounded border border-indigo-500/20">
            {row.original.event_type}
          </span>
        ),
      },
      {
        accessorKey: 'source_ip',
        header: 'Source & Destination',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-neutral-300">
            {row.original.source_ip} &rarr; {row.original.destination_ip}
            {row.original.port ? `:${row.original.port}` : ''}
          </span>
        ),
      },
      {
        accessorKey: 'protocol',
        header: 'Protocol',
        cell: ({ row }) => (
          <span className="font-mono text-[11px] text-neutral-400 uppercase">
            {row.original.protocol}
          </span>
        ),
      },
    ],
    []
  );

  return (
    <div className="space-y-4">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Radio className="w-5 h-5 text-indigo-400" />
            <h2 className="text-lg font-bold text-white">Security Event Telemetry</h2>
          </div>
          <p className="text-xs text-neutral-400 mt-0.5">
            Real-time feed of network, endpoint, and authentication security telemetry.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <DeleteAllButton
            noun="security events"
            description="Every security event is permanently deleted from the database, along with its links to incidents. Incidents themselves are kept. Running simulators and the live log console will keep adding new events."
            onDelete={() => api.deleteAllEvents()}
            summarize={(c) => `${c.events ?? 0} events and ${c.incident_links ?? 0} incident links removed.`}
            invalidate={['securityEvents', 'incidents', 'incidentEvents', 'dashboardMetrics']}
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

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-[#12151E] border border-white/[0.06]">
        <SearchInput
          value={search}
          onChange={(val) => {
            setSearch(val);
            setPage(1);
          }}
          placeholder="Filter by IP, signature, technique..."
        />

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
            <option value="INFO">Info</option>
          </select>
        </div>
      </div>

      {/* TanStack Table */}
      <DataTable
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        onRowClick={(event) => navigate(`/events/${event.id}`)}
        emptyTitle="No security events match criteria"
        emptyDescription="Try clearing filters or triggering an attack scenario in the Simulator."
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

