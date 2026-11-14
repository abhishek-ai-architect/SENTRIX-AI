import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Clock, Code, Terminal, Workflow, XCircle } from 'lucide-react';
import { ErrorState } from '@/components/ui/ErrorState';
import { PremiumButton } from '@/components/ui/PremiumButton';
import {
  PremiumCard,
  PremiumCardBody,
  PremiumCardHeader,
} from '@/components/ui/PremiumCard';
import { SkeletonLoader } from '@/components/ui/SkeletonLoader';
import { api } from '@/services/api/apiClient';

export const AgentRunDetailPage: React.FC = () => {
  const { runId } = useParams<{ runId: string }>();
  const navigate = useNavigate();

  const { data: run, isLoading, error } = useQuery({
    queryKey: ['agentRunDetail', runId],
    queryFn: () => api.getAgentRun(runId!),
    enabled: !!runId,
  });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <SkeletonLoader className="h-8 w-48" />
        <SkeletonLoader className="h-64 w-full" />
      </div>
    );
  }

  if (error || !run) {
    return (
      <ErrorState
        title="Agent Run Not Found"
        message={`Agent execution record ${runId} could not be retrieved.`}
        onRetry={() => navigate('/agents')}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <PremiumButton
            size="sm"
            variant="ghost"
            leftIcon={<ArrowLeft className="w-4 h-4" />}
            onClick={() => navigate('/agents')}
          >
            Back to Agent Runs
          </PremiumButton>
          <div className="h-4 w-px bg-white/[0.1]" />
          <div>
            <h2 className="text-base font-bold text-white font-mono">{run.id}</h2>
            <div className="text-[11px] text-neutral-400 font-mono">
              Model: {run.model_used} &bull; Latency: {run.execution_time_ms || 0} ms
            </div>
          </div>
        </div>

        <div>
          {run.status === 'COMPLETED' ? (
            <span className="text-xs text-emerald-400 bg-emerald-500/10 px-3 py-1 rounded-full border border-emerald-500/30 font-semibold inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" /> Completed
            </span>
          ) : (
            <span className="text-xs text-red-400 bg-red-500/10 px-3 py-1 rounded-full border border-red-500/30 font-semibold inline-flex items-center gap-1.5">
              <XCircle className="w-3.5 h-3.5" /> Failed
            </span>
          )}
        </div>
      </div>

      {/* Grid: Input & Output State */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Input State */}
        <PremiumCard>
          <PremiumCardHeader>
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-indigo-400" />
              <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">
                LangGraph Initial State Payload
              </h3>
            </div>
          </PremiumCardHeader>
          <PremiumCardBody>
            <pre className="p-4 rounded-xl bg-[#090B10] border border-white/[0.06] text-xs font-mono text-cyan-300 overflow-x-auto max-h-[350px]">
              {JSON.stringify(run.input_state, null, 2)}
            </pre>
          </PremiumCardBody>
        </PremiumCard>

        {/* Output State */}
        <PremiumCard>
          <PremiumCardHeader>
            <div className="flex items-center gap-2">
              <Code className="w-4 h-4 text-emerald-400" />
              <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">
                Synthesized Output State & Findings
              </h3>
            </div>
          </PremiumCardHeader>
          <PremiumCardBody>
            <pre className="p-4 rounded-xl bg-[#090B10] border border-white/[0.06] text-xs font-mono text-emerald-300 overflow-x-auto max-h-[350px]">
              {JSON.stringify(run.output_state || { status: 'Running or no output' }, null, 2)}
            </pre>
          </PremiumCardBody>
        </PremiumCard>
      </div>

      {/* Tool Calls Inspector */}
      {run.tool_calls && (
        <PremiumCard>
          <PremiumCardHeader>
            <div className="flex items-center gap-2">
              <Workflow className="w-4 h-4 text-indigo-400" />
              <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">
                Agent Tool Invocations & Vector Queries
              </h3>
            </div>
          </PremiumCardHeader>
          <PremiumCardBody>
            <pre className="p-4 rounded-xl bg-[#090B10] border border-white/[0.06] text-xs font-mono text-amber-300 overflow-x-auto max-h-[250px]">
              {JSON.stringify(run.tool_calls, null, 2)}
            </pre>
          </PremiumCardBody>
        </PremiumCard>
      )}
    </div>
  );
};

