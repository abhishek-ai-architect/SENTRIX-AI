import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertOctagon,
  ArrowLeft,
  Bot,
  CheckCircle2,
  Clock,
  FileText,
  Flame,
  Radar,
  Radio,
  ThumbsDown,
  ThumbsUp,
  RefreshCw,
  Shield,
  ShieldAlert,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { PremiumButton } from '@/components/ui/PremiumButton';
import {
  PremiumCard,
  PremiumCardBody,
  PremiumCardFooter,
  PremiumCardHeader,
} from '@/components/ui/PremiumCard';
import { SeverityBadge } from '@/components/ui/SeverityBadge';
import { SkeletonLoader } from '@/components/ui/SkeletonLoader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { api } from '@/services/api/apiClient';
import { useNotificationStore } from '@/stores/notificationStore';
import { ActionName, AiInvestigationModal } from './AiInvestigationModal';
import type { LearnedDetection, VerdictResult } from '@/types';

export const IncidentDetailPage: React.FC = () => {
  const { incidentId } = useParams<{ incidentId: string }>();
  const navigate = useNavigate();
  const { addToast } = useNotificationStore();

  const [approvalModalOpen, setApprovalModalOpen] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [isGeneratingReport, setIsGeneratingReport] = useState(false);
  const [investigateOpen, setInvestigateOpen] = useState(false);

  const {
    data: incident,
    isLoading,
    refetch,
    error,
  } = useQuery({
    queryKey: ['incident', incidentId],
    queryFn: () => api.getIncident(incidentId!),
    enabled: !!incidentId,
  });

  const { data: correlatedEvents } = useQuery({
    queryKey: ['incidentEvents', incidentId],
    queryFn: () => api.getIncidentEvents(incidentId!),
    enabled: !!incidentId,
  });

  const queryClient = useQueryClient();
  const [verdictResult, setVerdictResult] = useState<VerdictResult | null>(null);
  // Learned patterns that raised this incident (carried on each escalated event's payload).
  const learned = useMemo(() => {
    const byId = new Map<string, LearnedDetection & { events: number }>();
    (correlatedEvents ?? []).forEach((ev) => {
      const dets = ((ev.payload_json ?? {}) as { learned_detections?: LearnedDetection[] }).learned_detections ?? [];
      dets.forEach((d) => {
        const row = byId.get(d.pattern_id);
        byId.set(d.pattern_id, row ? { ...row, events: row.events + 1 } : { ...d, events: 1 });
      });
    });
    return [...byId.values()].sort((a, b) => b.events - a.events);
  }, [correlatedEvents]);
  const verdict = useMutation({
    mutationFn: (v: 'TRUE_POSITIVE' | 'FALSE_POSITIVE') => api.recordIncidentVerdict(incidentId!, v),
    onSuccess: (result) => {
      setVerdictResult(result);
      queryClient.setQueryData(['incident', incidentId], result.incident);
      queryClient.invalidateQueries({ queryKey: ['learnedPatterns'] });
      addToast({
        type: 'success',
        title: result.incident.analyst_verdict === 'TRUE_POSITIVE' ? 'Confirmed as a real threat' : 'Marked as a false positive',
        message: `${result.pattern_updates.length} learned pattern(s) updated from your verdict.`,
      });
    },
    onError: (e: Error) => addToast({ type: 'error', title: 'Verdict not saved', message: e.message }),
  });

  const handleApprovePlan = async (approved: boolean) => {
    setIsApproving(true);
    try {
      await api.approveIncidentResponse(
        incidentId!,
        approved,
        approved
          ? 'Authorized containment actions via SOC console.'
          : 'Rejected by analyst review.'
      );
      addToast({
        type: approved ? 'success' : 'info',
        title: approved ? 'Response Plan Approved' : 'Response Plan Rejected',
        message: approved
          ? `Incident ${incidentId} marked CONTAINED. Mitigations authorized.`
          : 'Mitigation plan flagged as rejected.',
      });
      setApprovalModalOpen(false);
      refetch();
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Action Failed',
        message: err.message || 'Failed to update approval status.',
      });
    } finally {
      setIsApproving(false);
    }
  };

  const handleGenerateReport = async () => {
    setIsGeneratingReport(true);
    try {
      const rep = await api.generateReport(incidentId!, 'INCIDENT_SUMMARY');
      addToast({
        type: 'success',
        title: 'Report Generated',
        message: `Incident summary report ${rep.id} created successfully.`,
      });
      navigate(`/reports/${rep.id}`);
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Generation Failed',
        message: err.message || 'Could not generate report.',
      });
    } finally {
      setIsGeneratingReport(false);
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

  if (error || !incident) {
    return (
      <ErrorState
        title="Incident Not Found"
        message={`Incident record ${incidentId} could not be retrieved.`}
        onRetry={() => navigate('/incidents')}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Breadcrumb & Actions Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <PremiumButton
            size="sm"
            variant="ghost"
            leftIcon={<ArrowLeft className="w-4 h-4" />}
            onClick={() => navigate('/incidents')}
          >
            Back to Incidents
          </PremiumButton>
          <div className="h-4 w-px bg-white/[0.1]" />
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-bold text-indigo-400">{incident.id}</span>
              <SeverityBadge severity={incident.severity} size="sm" />
              <StatusBadge status={incident.status} size="sm" />
            </div>
            <h1 className="text-base font-bold text-white mt-0.5">{incident.title}</h1>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-3">
          <PremiumButton
            variant="primary"
            size="sm"
            leftIcon={<Sparkles className="w-4 h-4 text-indigo-300" />}
            onClick={() => setInvestigateOpen(true)}
          >
            Run AI Investigation
          </PremiumButton>

          <PremiumButton
            variant="secondary"
            size="sm"
            isLoading={isGeneratingReport}
            leftIcon={<FileText className="w-4 h-4" />}
            onClick={handleGenerateReport}
          >
            Generate Report
          </PremiumButton>
        </div>
      </div>

      {/* Overview Metadata Grid */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <PremiumCard className="p-4">
          <span className="text-[11px] text-neutral-400 uppercase tracking-wider font-semibold">
            Attack Category
          </span>
          <div className="text-sm font-semibold text-white mt-1">
            {incident.attack_category}
          </div>
          <div className="text-[11px] font-mono text-neutral-500 mt-0.5">
            MITRE: {incident.mitre_technique || 'T1110.001'}
          </div>
        </PremiumCard>

        <PremiumCard className="p-4">
          <span className="text-[11px] text-neutral-400 uppercase tracking-wider font-semibold">
            Suspect Source IP
          </span>
          <div className="text-sm font-mono font-semibold text-white mt-1">
            {incident.source_ip || 'N/A'}
          </div>
          <div className="text-[11px] text-neutral-500 mt-0.5">External adversary vector</div>
        </PremiumCard>

        <PremiumCard className="p-4">
          <span className="text-[11px] text-neutral-400 uppercase tracking-wider font-semibold">
            Correlated Telemetry
          </span>
          <div className="text-sm font-mono font-semibold text-white mt-1">
            {incident.event_count} Security Events
          </div>
          <div className="text-[11px] text-emerald-400 mt-0.5">Clustered by rule engine</div>
        </PremiumCard>

        <PremiumCard className="p-4">
          <span className="text-[11px] text-neutral-400 uppercase tracking-wider font-semibold">
            Mitigation Review Gate
          </span>
          <div className="text-sm font-semibold mt-1">
            {incident.human_approved ? (
              <span className="text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" /> Approved
              </span>
            ) : (
              <span className="text-amber-400 flex items-center gap-1.5">
                <Clock className="w-4 h-4" /> Pending Human Sign-off
              </span>
            )}
          </div>
          <div className="text-[11px] text-neutral-500 mt-0.5">Human-in-the-Loop</div>
        </PremiumCard>
      </div>

      {/* Main Content Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: Triage & Hypotheses */}
        <div className="lg:col-span-2 space-y-6">
          {/* Triage Summary */}
          <PremiumCard>
            <PremiumCardHeader>
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-indigo-400" />
                <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">
                  Automated Triage Assessment
                </h3>
              </div>
            </PremiumCardHeader>
            <PremiumCardBody>
              <p className="text-xs text-neutral-300 leading-relaxed">
                {incident.triage_summary ||
                  'Initial triage: Telemetry indicates an ongoing adversarial campaign. Severity elevated based on repeated authentication failure thresholds.'}
              </p>
            </PremiumCardBody>
          </PremiumCard>

          {/* Response Recommendations & Human Sign-off Gate */}
          <PremiumCard className="border-indigo-500/30">
            <PremiumCardHeader className="bg-indigo-950/20">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-indigo-400" />
                <h3 className="text-xs font-semibold tracking-wider uppercase text-indigo-200">
                  Proposed Response Mitigation Plan (NIST SP 800-61r2)
                </h3>
              </div>
              <span className="text-[10px] uppercase font-mono tracking-widest text-indigo-400 bg-indigo-500/20 px-2 py-0.5 rounded border border-indigo-500/30">
                Requires Authorization
              </span>
            </PremiumCardHeader>
            <PremiumCardBody className="space-y-4">
              <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-xs text-amber-200">
                <strong>Mandatory Human Gate</strong>: SENTRIX AI does not perform autonomous network execution without explicit human authorization. Review proposed steps below.
              </div>

              {incident.response_recommendations ? (
                <div className="space-y-3">
                  {incident.response_recommendations.containment_steps?.map((step: any, idx: number) => (
                    <div
                      key={idx}
                      className="p-3 rounded-lg bg-black/30 border border-white/[0.06] flex items-start justify-between gap-3 text-xs"
                    >
                      <div className="space-y-1 min-w-0 [overflow-wrap:anywhere]">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                          <span className="font-mono font-bold text-indigo-400 shrink-0">Step {step.step}:</span>
                          <span className="font-semibold text-white break-words">
                            <ActionName name={String(step.action ?? '')} />
                          </span>
                          {step.target && <span className="text-[10px] text-neutral-400 font-mono break-words">[{step.target}]</span>}
                        </div>
                        <p className="text-neutral-400 text-xs">{step.description}</p>
                      </div>
                      <span className="shrink-0 whitespace-nowrap text-[10px] font-mono uppercase text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20">
                        {step.risk_level} Risk
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-4 text-center text-xs text-neutral-400">
                  No response plan synthesized yet. Click <strong>Run AI Investigation</strong> above to initiate multi-agent mitigation planning.
                </div>
              )}
            </PremiumCardBody>
            <PremiumCardFooter>
              <div className="text-[11px] text-neutral-400">
                Status: {incident.human_approved ? 'Mitigations Approved' : 'Awaiting Analyst Sign-off'}
              </div>
              <div className="flex items-center gap-2">
                {!incident.human_approved && (
                  <PremiumButton
                    size="sm"
                    variant="primary"
                    leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
                    onClick={() => setApprovalModalOpen(true)}
                  >
                    Authorize Mitigation Plan
                  </PremiumButton>
                )}
              </div>
            </PremiumCardFooter>
          </PremiumCard>
        </div>

        {/* Right Column: Correlated Events Feed */}
        <div className="space-y-6">
          <PremiumCard>
            <PremiumCardHeader>
              <div className="flex items-center gap-2">
                <Radar className="w-4 h-4 text-emerald-400" />
                <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">
                  Learned detections &amp; verdict
                </h3>
              </div>
            </PremiumCardHeader>
            <PremiumCardBody className="space-y-3">
              {learned.length ? (
                <ul className="space-y-2" aria-label="Learned detections that raised this incident">
                  {learned.slice(0, 6).map((d) => {
                    const update = verdictResult?.pattern_updates.find((u) => u.pattern_id === d.pattern_id);
                    return (
                      <li key={d.pattern_id} className="text-xs">
                        <div className="text-neutral-100">{d.name}</div>
                        <div className="font-mono text-[10px] text-neutral-500">
                          {d.kind} · {d.mitre_technique ?? 'n/a'} · {d.events} event{d.events === 1 ? '' : 's'} · confidence{' '}
                          {update ? (
                            <span className="text-white">
                              {Math.round(update.before * 100)}% → {Math.round(update.after * 100)}%
                            </span>
                          ) : (
                            `${Math.round(d.confidence * 100)}%`
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-[11px] text-neutral-500">
                  Raised by a built-in correlation rule; no learned pattern is attached to these events.
                </p>
              )}
              <div className="pt-2 border-t border-white/[0.06]">
                <p className="text-[11px] text-neutral-400 mb-2">
                  {incident.analyst_verdict === 'TRUE_POSITIVE'
                    ? 'You confirmed this as a real threat.'
                    : incident.analyst_verdict === 'FALSE_POSITIVE'
                      ? 'You marked this as a false positive (incident closed).'
                      : 'Your verdict teaches the patterns above: confirmations raise their confidence, false positives lower it.'}
                </p>
                <div className="flex gap-2">
                  <PremiumButton
                    size="sm"
                    variant={incident.analyst_verdict === 'TRUE_POSITIVE' ? 'primary' : 'outline'}
                    leftIcon={<ThumbsUp className="w-3.5 h-3.5" />}
                    isLoading={verdict.isPending && verdict.variables === 'TRUE_POSITIVE'}
                    disabled={verdict.isPending || incident.analyst_verdict === 'TRUE_POSITIVE'}
                    onClick={() => verdict.mutate('TRUE_POSITIVE')}
                  >
                    Real threat
                  </PremiumButton>
                  <PremiumButton
                    size="sm"
                    variant={incident.analyst_verdict === 'FALSE_POSITIVE' ? 'danger' : 'outline'}
                    leftIcon={<ThumbsDown className="w-3.5 h-3.5" />}
                    isLoading={verdict.isPending && verdict.variables === 'FALSE_POSITIVE'}
                    disabled={verdict.isPending || incident.analyst_verdict === 'FALSE_POSITIVE'}
                    onClick={() => verdict.mutate('FALSE_POSITIVE')}
                  >
                    False positive
                  </PremiumButton>
                </div>
              </div>
            </PremiumCardBody>
          </PremiumCard>
          <PremiumCard>
            <PremiumCardHeader>
              <div className="flex items-center gap-2">
                <Radio className="w-4 h-4 text-indigo-400" />
                <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">
                  Correlated Telemetry ({correlatedEvents?.length || 0})
                </h3>
              </div>
            </PremiumCardHeader>
            <div className="divide-y divide-white/[0.04] max-h-[460px] overflow-y-auto">
              {correlatedEvents?.length ? (
                correlatedEvents.map((ev) => (
                  <Link
                    key={ev.id}
                    to={`/events/${ev.id}`}
                    className="p-3 block hover:bg-white/[0.03] transition-colors text-xs"
                  >
                    <div className="flex items-center justify-between mb-1">
                      <SeverityBadge severity={ev.severity} size="sm" />
                      <span className="font-mono text-[10px] text-neutral-500">
                        {new Date(ev.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                    <div className="font-medium text-neutral-200 truncate">{ev.signature_name}</div>
                    <div className="font-mono text-[11px] text-neutral-500 truncate mt-0.5">
                      {ev.source_ip} &rarr; {ev.destination_ip}:{ev.port || 'N/A'}
                    </div>
                  </Link>
                ))
              ) : (
                <div className="p-6 text-center text-xs text-neutral-500">
                  No correlated events linked to this incident.
                </div>
              )}
            </div>
          </PremiumCard>
        </div>
      </div>

      {/* Human Approval Confirmation Dialog */}
      <ConfirmDialog
        isOpen={approvalModalOpen}
        onClose={() => setApprovalModalOpen(false)}
        onConfirm={() => handleApprovePlan(true)}
        title="Authorize Response Mitigation Plan"
        description="Are you sure you want to approve the proposed simulated network containment actions? This will transition the incident status to CONTAINED."
        confirmLabel="Authorize Mitigations"
        isLoading={isApproving}
      />

      <AiInvestigationModal
        incidentId={incident.id}
        open={investigateOpen}
        onClose={() => setInvestigateOpen(false)}
        onFinished={() => {
          refetch();
          queryClient.invalidateQueries({ queryKey: ['agentRuns'] });
        }}
      />
    </div>
  );
};

