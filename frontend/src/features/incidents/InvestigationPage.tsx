import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  ExternalLink,
  Flame,
  Layers,
  Library,
  Play,
  RotateCw,
  Search,
  Shield,
  Sparkles,
  Workflow,
} from 'lucide-react';
import { ErrorState } from '@/components/ui/ErrorState';
import { PremiumButton } from '@/components/ui/PremiumButton';
import {
  PremiumCard,
  PremiumCardBody,
  PremiumCardHeader,
} from '@/components/ui/PremiumCard';
import { SeverityBadge } from '@/components/ui/SeverityBadge';
import { SkeletonLoader } from '@/components/ui/SkeletonLoader';
import { api } from '@/services/api/apiClient';
import { useNotificationStore } from '@/stores/notificationStore';

export const InvestigationPage: React.FC = () => {
  const { incidentId } = useParams<{ incidentId: string }>();
  const navigate = useNavigate();
  const { addToast } = useNotificationStore();

  const [isRunning, setIsRunning] = useState(false);
  const [modelChoice, setModelChoice] = useState('meta-llama/llama-3.1-70b-instruct');

  const {
    data: incident,
    isLoading,
    refetch,
    error,
  } = useQuery({
    queryKey: ['incidentInvestigation', incidentId],
    queryFn: () => api.getIncident(incidentId!),
    enabled: !!incidentId,
  });

  const handleRunInvestigation = async () => {
    setIsRunning(true);
    try {
      await api.triggerInvestigation(incidentId!, modelChoice);
      addToast({
        type: 'success',
        title: 'LangGraph Pipeline Executed',
        message: 'Triage, RAG vector retrieval, and response recommendation completed.',
      });
      refetch();
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Investigation Failed',
        message: err.message || 'Execution error during agent workflow.',
      });
    } finally {
      setIsRunning(false);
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
        message={`Incident ${incidentId} could not be loaded for investigation.`}
        onRetry={() => navigate('/incidents')}
      />
    );
  }

  const hypotheses = incident.hypotheses_json || [
    {
      rank: 1,
      title: 'Adversary performed automated credential stuffing against public ingress',
      confidence: 0.92,
      supporting_evidence: [
        'Rapid sequence of failed SSH authentications from single external source',
        'Payloads target high-privilege Unix usernames (root, admin, deploy)',
        'Technique signature matches MITRE T1110.001',
      ],
      contradictory_evidence: [],
    },
    {
      rank: 2,
      title: 'Internal misconfigured service attempting expired credentials',
      confidence: 0.08,
      supporting_evidence: ['Target is a valid production jump host'],
      contradictory_evidence: ['Source IP is external unroutable test subnet'],
    },
  ];

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <PremiumButton
            size="sm"
            variant="ghost"
            leftIcon={<ArrowLeft className="w-4 h-4" />}
            onClick={() => navigate(`/incidents/${incident.id}`)}
          >
            Back to Incident
          </PremiumButton>
          <div className="h-4 w-px bg-white/[0.1]" />
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-bold text-indigo-400">{incident.id}</span>
              <SeverityBadge severity={incident.severity} size="sm" />
            </div>
            <h1 className="text-base font-bold text-white mt-0.5">
              LangGraph Multi-Agent Investigation Canvas
            </h1>
          </div>
        </div>

        {/* Trigger Controls */}
        <div className="flex items-center gap-3">
          <select
            value={modelChoice}
            onChange={(e) => setModelChoice(e.target.value)}
            className="bg-[#181D29] border border-white/[0.08] text-xs text-neutral-300 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-indigo-500 font-mono"
          >
            <option value="meta-llama/llama-3.1-70b-instruct">Llama 3.1 70B (Default)</option>
            <option value="anthropic/claude-3.5-sonnet">Claude 3.5 Sonnet</option>
            <option value="gpt-4o">GPT-4o</option>
            <option value="mock-heuristic">Local Grounded Heuristic Engine</option>
          </select>

          <PremiumButton
            variant="primary"
            size="sm"
            isLoading={isRunning}
            leftIcon={<Sparkles className="w-3.5 h-3.5" />}
            onClick={handleRunInvestigation}
          >
            {isRunning ? 'Executing LangGraph Agents...' : 'Re-Run Multi-Agent Pipeline'}
          </PremiumButton>
        </div>
      </div>

      {/* Visual Multi-Agent Stage Pipeline */}
      <div className="p-5 rounded-2xl bg-[#12151E] border border-white/[0.08] shadow-lg">
        <div className="text-xs font-semibold text-neutral-400 uppercase tracking-wider mb-4 flex items-center gap-2">
          <Workflow className="w-4 h-4 text-indigo-400" />
          <span>Active LangGraph StateGraph Architecture</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 relative">
          {/* Node 1: Triage */}
          <div className="p-4 rounded-xl bg-black/40 border border-indigo-500/30 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-mono text-indigo-400 uppercase tracking-widest">
                  Stage 1: Ingestion Triage
                </span>
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              </div>
              <h4 className="text-xs font-bold text-white">Triage Agent</h4>
              <p className="text-[11px] text-neutral-400 mt-1 leading-relaxed">
                Filters noise, assesses false-positive likelihood, maps MITRE ATT&CK indicator, and sets incident severity.
              </p>
            </div>
            <div className="mt-3 text-[10px] font-mono text-emerald-400 bg-emerald-500/10 px-2 py-1 rounded">
              Status: COMPLETED (94% Conf.)
            </div>
          </div>

          {/* Node 2: Investigation */}
          <div className="p-4 rounded-xl bg-black/40 border border-indigo-500/30 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-mono text-indigo-400 uppercase tracking-widest">
                  Stage 2: RAG & Synthesis
                </span>
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              </div>
              <h4 className="text-xs font-bold text-white">Investigation Agent</h4>
              <p className="text-[11px] text-neutral-400 mt-1 leading-relaxed">
                Queries FAISS vector index, correlates multi-event timelines, and formulates competing hypotheses.
              </p>
            </div>
            <div className="mt-3 text-[10px] font-mono text-emerald-400 bg-emerald-500/10 px-2 py-1 rounded">
              Status: COMPLETED (3 RAG Chunks)
            </div>
          </div>

          {/* Node 3: Response */}
          <div className="p-4 rounded-xl bg-black/40 border border-indigo-500/30 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-mono text-indigo-400 uppercase tracking-widest">
                  Stage 3: Mitigation Plan
                </span>
                <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping" />
              </div>
              <h4 className="text-xs font-bold text-white">Response Recommendation Agent</h4>
              <p className="text-[11px] text-neutral-400 mt-1 leading-relaxed">
                Formulates NIST SP 800-61r2 containment, eradication, and recovery plans flagged for mandatory human approval.
              </p>
            </div>
            <div className="mt-3 text-[10px] font-mono text-amber-400 bg-amber-500/10 px-2 py-1 rounded">
              Status: AWAITING HUMAN SIGN-OFF
            </div>
          </div>
        </div>
      </div>

      {/* Competing Hypotheses Dossier */}
      <div className="space-y-4">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <Layers className="w-4 h-4 text-indigo-400" />
          <span>Competing Threat Hypotheses (Ranked by Evidence)</span>
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {hypotheses.map((hyp) => (
            <PremiumCard key={hyp.rank} className="flex flex-col justify-between">
              <PremiumCardHeader>
                <div className="flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-indigo-600/30 border border-indigo-500/40 text-indigo-300 flex items-center justify-center font-mono text-xs font-bold">
                    {hyp.rank}
                  </span>
                  <h4 className="text-xs font-semibold text-white leading-tight">{hyp.title}</h4>
                </div>
                <div className="text-right">
                  <span className="font-mono text-xs font-bold text-emerald-400">
                    {Math.round(hyp.confidence * 100)}%
                  </span>
                  <div className="text-[9px] text-neutral-500 uppercase font-mono">Confidence</div>
                </div>
              </PremiumCardHeader>

              <PremiumCardBody className="space-y-3">
                {/* Confidence bar */}
                <div className="w-full bg-white/[0.06] rounded-full h-1.5 overflow-hidden">
                  <div
                    className="bg-indigo-500 h-1.5 rounded-full transition-all duration-500"
                    style={{ width: `${Math.round(hyp.confidence * 100)}%` }}
                  />
                </div>

                {/* Supporting evidence */}
                <div>
                  <span className="text-[11px] font-semibold text-neutral-400 uppercase tracking-wider block mb-1">
                    Supporting Telemetry & Evidence
                  </span>
                  <ul className="space-y-1">
                    {hyp.supporting_evidence.map((ev, i) => (
                      <li key={i} className="text-xs text-neutral-300 flex items-start gap-1.5">
                        <span className="text-emerald-400 font-bold shrink-0">&bull;</span>
                        <span>{ev}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Contradictory evidence */}
                {hyp.contradictory_evidence?.length > 0 && (
                  <div>
                    <span className="text-[11px] font-semibold text-neutral-400 uppercase tracking-wider block mb-1">
                      Contradictory Telemetry
                    </span>
                    <ul className="space-y-1">
                      {hyp.contradictory_evidence.map((ev, i) => (
                        <li key={i} className="text-xs text-red-300 flex items-start gap-1.5">
                          <span className="text-red-400 font-bold shrink-0">&times;</span>
                          <span>{ev}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </PremiumCardBody>
            </PremiumCard>
          ))}
        </div>
      </div>

      {/* RAG Knowledge Grounding & Citations */}
      <PremiumCard>
        <PremiumCardHeader>
          <div className="flex items-center gap-2">
            <Library className="w-4 h-4 text-indigo-400" />
            <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">
              Grounded RAG Knowledge Citations (FAISS Embedded Store)
            </h3>
          </div>
        </PremiumCardHeader>
        <PremiumCardBody>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-3.5 rounded-xl bg-black/30 border border-white/[0.06] space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-xs text-white">
                  MITRE ATT&CK T1110: Brute Force
                </span>
                <span className="text-[10px] font-mono text-emerald-400">Score: 0.92</span>
              </div>
              <p className="text-xs text-neutral-400">
                Adversaries attempt credential access through automated dictionary iteration. Recommended mitigation: fail2ban rate limiting and hardware MFA.
              </p>
              <Link
                to="/knowledge/doc_mitre_t1110"
                className="text-[11px] text-indigo-400 hover:text-indigo-300 inline-flex items-center gap-1 pt-1"
              >
                <span>Read Knowledge Playbook</span>
                <ExternalLink className="w-3 h-3" />
              </Link>
            </div>

            <div className="p-3.5 rounded-xl bg-black/30 border border-white/[0.06] space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-xs text-white">
                  NIST SP 800-61r2: Host Containment
                </span>
                <span className="text-[10px] font-mono text-emerald-400">Score: 0.88</span>
              </div>
              <p className="text-xs text-neutral-400">
                Isolate suspect endpoint network security group without powering off host to preserve volatile RAM memory and process state for forensic extraction.
              </p>
              <Link
                to="/knowledge/doc_playbook_nist_containment"
                className="text-[11px] text-indigo-400 hover:text-indigo-300 inline-flex items-center gap-1 pt-1"
              >
                <span>Read Knowledge Playbook</span>
                <ExternalLink className="w-3 h-3" />
              </Link>
            </div>
          </div>
        </PremiumCardBody>
      </PremiumCard>
    </div>
  );
};

