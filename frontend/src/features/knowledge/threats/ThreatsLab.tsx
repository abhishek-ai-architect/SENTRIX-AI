import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import {
  BadgeCheck,
  Bot,
  Code2,
  FileText,
  FlaskConical,
  Hammer,
  Pencil,
  Play,
  RotateCcw,
  Save,
  ShieldQuestion,
  Sparkles,
  ThumbsDown,
  X,
} from 'lucide-react';
import { clsx } from 'clsx';
import { SearchInput } from '@/components/ui/SearchInput';
import { SkeletonLoader } from '@/components/ui/SkeletonLoader';
import { api } from '@/services/api/apiClient';
import { useAuthStore } from '@/stores/authStore';
import { useNotificationStore } from '@/stores/notificationStore';
import type {
  EmulationRunResult,
  EmulationStatus,
  EmulationSummary,
  EmulationSurface,
  ThreatDetail,
  ThreatSummary,
} from '@/types';
import { KindBadge, SeverityBadge } from '../detections/LearnedDetectionsPage';
import { CodeEditor } from './CodeEditor';
import { PipelineRunCard, usePipelineRuns } from './PipelineSteps';
import { LogsPanel, RecordsTable, ScoreTiles, VerificationReport } from './RunResults';

export const EMULATION_STATUS: Record<EmulationStatus, { label: string; tone: string }> = {
  DRAFT: { label: 'Draft', tone: 'text-neutral-300 border-white/15 bg-white/[0.04]' },
  VERIFYING: { label: 'Verifying', tone: 'text-sky-300 border-sky-500/30 bg-sky-500/10' },
  AWAITING_APPROVAL: { label: 'Awaiting approval', tone: 'text-[#fdd27a] border-[#fbb315]/40 bg-[#fbb315]/10' },
  APPROVED: { label: 'Approved · live', tone: 'text-[#7fd98b] border-[#0aac23]/40 bg-[#0aac23]/10' },
  REJECTED: { label: 'Rejected', tone: 'text-neutral-400 border-white/15 bg-white/[0.03]' },
  FAILED: { label: 'Failed verification', tone: 'text-[#ff8a8b] border-[#dc3c3d]/40 bg-[#dc3c3d]/10' },
  RETIRED: { label: 'Retired', tone: 'text-neutral-500 border-white/10 bg-transparent' },
};

export const EmulationStatusBadge: React.FC<{ status: EmulationStatus }> = ({ status }) => (
  <span className={clsx('px-1.5 py-0.5 rounded border text-[10px] font-mono uppercase whitespace-nowrap', EMULATION_STATUS[status].tone)}>
    {EMULATION_STATUS[status].label}
  </span>
);

const SourceBadge: React.FC<{ source: ThreatSummary['source'] }> = ({ source }) =>
  source === 'LEARNED' ? (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono uppercase text-emerald-300 border-emerald-500/30 bg-emerald-500/10">
      <Sparkles className="w-3 h-3" aria-hidden /> Learned
    </span>
  ) : (
    <span className="px-1.5 py-0.5 rounded border text-[10px] font-mono uppercase text-neutral-400 border-white/10">Built-in</span>
  );

const authorLabel = (a: string) =>
  a === 'seed'
    ? 'built-in'
    : a.startsWith('emulation-engineer:')
      ? `AI (${a.split(':').slice(1).join(':')})`
      : a.startsWith('rewrite:')
        ? `AI rewrite (${a.split(':').slice(1).join(':')})`
        : a === 'offline-template'
          ? 'offline template'
          : a.replace(/^user:/, '');

type Filter = 'all' | 'approved' | 'pending' | 'learned' | 'missing';

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'approved', label: 'Approved · ready to simulate' },
  { key: 'pending', label: 'Awaiting approval' },
  { key: 'learned', label: 'Learned by AI' },
  { key: 'missing', label: 'No live emulation' },
];

// ------------------------------------------------------------------------------------- list
const ThreatList: React.FC<{
  threats: ThreatSummary[];
  selected?: string;
  onSelect: (t: ThreatSummary) => void;
  filter: Filter;
  setFilter: (f: Filter) => void;
}> = ({ threats, selected, onSelect, filter, setFilter }) => {
  const [search, setSearch] = useState('');
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return threats.filter((t) => {
      const live = Object.values(t.emulations).some((s) => s?.approved != null);
      if (filter === 'approved' && !live) return false;
      if (filter === 'pending' && !t.pending_approval) return false;
      if (filter === 'learned' && t.source !== 'LEARNED') return false;
      if (filter === 'missing' && live) return false;
      return !q || t.name.toLowerCase().includes(q) || t.key.toLowerCase().includes(q) || (t.mitre_technique ?? '').toLowerCase().includes(q);
    });
  }, [threats, filter, search]);

  return (
    <aside className="rounded-xl bg-panel border border-white/[0.06] flex flex-col min-h-0" aria-label="Threats">
      <div className="p-3 space-y-2 border-b border-white/[0.06]">
        <SearchInput value={search} onChange={setSearch} placeholder="Search threats..." />
        <div className="flex flex-wrap gap-1" role="group" aria-label="Filter threats">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={clsx(
                'px-2 py-0.5 rounded-md text-[10px] border transition-colors',
                filter === f.key ? 'bg-emerald-600 border-emerald-500 text-on-accent' : 'border-white/[0.08] text-neutral-400 hover:text-white'
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>
      <ul className="overflow-y-auto max-h-[70vh] p-1.5 space-y-1">
        {shown.map((t) => {
          const active = selected === t.id || selected === t.key;
          return (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => onSelect(t)}
                aria-current={active ? 'true' : undefined}
                className={clsx(
                  'w-full text-left rounded-lg px-2.5 py-2 border transition-colors',
                  active ? 'border-emerald-500/40 bg-emerald-500/[0.07]' : 'border-transparent hover:bg-white/[0.03]'
                )}
              >
                <div className="flex items-center gap-1.5">
                  <span className="text-xs text-white truncate">{t.name}</span>
                  {t.source === 'LEARNED' && <Sparkles className="w-3 h-3 text-emerald-300 shrink-0" aria-label="learned by AI" />}
                  {t.pending_approval > 0 && (
                    <span className="ml-auto inline-flex items-center gap-0.5 text-[10px] font-mono text-[#fdd27a]" title="Awaiting approval">
                      <ShieldQuestion className="w-3 h-3" aria-hidden /> {t.pending_approval}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[10px] font-mono text-neutral-500">
                  <span>{t.mitre_technique ?? t.category}</span>
                  <span>{t.patterns} detection{t.patterns === 1 ? '' : 's'}</span>
                  {t.surfaces.map((s) => {
                    const st = t.emulations[s];
                    return (
                      <span key={s} className={st?.approved != null ? 'text-[#7fd98b]' : 'text-neutral-600'}>
                        {s.toLowerCase()} {st?.approved != null ? `v${st.approved}` : '—'}
                      </span>
                    );
                  })}
                </div>
              </button>
            </li>
          );
        })}
        {shown.length === 0 && <li className="p-4 text-center text-xs text-neutral-500">No threats match.</li>}
      </ul>
    </aside>
  );
};

// ------------------------------------------------------------------------------------- profile
const ThreatProfile: React.FC<{ threat: ThreatDetail }> = ({ threat }) => {
  const watch = threat.patterns.filter((p) => p.kind === 'WATCH');
  const detections = threat.patterns.filter((p) => p.kind !== 'WATCH');
  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
      <section className="rounded-xl bg-panel border border-white/[0.06] p-4" aria-labelledby="procedure-title">
        <h4 id="procedure-title" className="text-xs font-semibold text-white">How attackers do it</h4>
        {threat.description && <p className="mt-1 text-[11px] text-neutral-400 leading-relaxed">{threat.description}</p>}
        {threat.procedure.length > 0 ? (
          <ol className="mt-2 space-y-1 list-decimal list-inside text-[11px] text-neutral-300">
            {threat.procedure.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        ) : (
          <p className="mt-2 text-[11px] text-neutral-500">No procedure recorded.</p>
        )}
        {threat.evidence.length > 0 && (
          <div className="mt-3">
            <h5 className="text-[10px] uppercase tracking-wider text-neutral-500 font-mono">Learned from</h5>
            <ul className="mt-1 space-y-1.5">
              {threat.evidence.slice(-4).map((e, i) => (
                <li key={i} className="text-[11px]">
                  <Link to={`/knowledge/${e.document_id}`} className="inline-flex items-center gap-1 text-indigo-300 hover:text-indigo-200">
                    <FileText className="w-3 h-3" aria-hidden /> {e.title}
                  </Link>
                  <q className="block mt-0.5 text-neutral-400 italic line-clamp-2">{e.quote}</q>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
      <section className="rounded-xl bg-panel border border-white/[0.06] p-4" aria-labelledby="threat-detections-title">
        <h4 id="threat-detections-title" className="text-xs font-semibold text-white">
          Detections <span className="font-mono text-neutral-500">{detections.length}</span>
        </h4>
        <p className="text-[10px] text-neutral-500">Validated against normal traffic, then live automatically.</p>
        <ul className="mt-2 space-y-1 max-h-48 overflow-y-auto">
          {detections.map((p) => (
            <li key={p.id} className={clsx('flex items-start gap-2 text-[11px]', p.status !== 'ACTIVE' && 'opacity-50')}>
              <KindBadge kind={p.kind} />
              <span className="min-w-0">
                <span className="text-neutral-200">{p.name}</span>
                <code className="block text-[10px] text-neutral-500 truncate" title={p.pattern}>
                  {p.match_field}: {p.pattern}
                  {p.kind === 'THRESHOLD' && ` · ≥${p.threshold_count} in ${p.threshold_window_seconds}s`}
                </code>
                {p.learned_by.startsWith('refine:') && (
                  <span className="text-[9px] font-mono text-emerald-300/80">refined against the emulation</span>
                )}
              </span>
              <span className="ml-auto font-mono text-[10px] text-neutral-500 shrink-0">{p.hits} hits</span>
            </li>
          ))}
          {detections.length === 0 && <li className="text-[11px] text-neutral-500">None yet: train a document about this threat.</li>}
        </ul>
        {watch.length > 0 && (
          <p className="mt-2 text-[10px] text-neutral-500">
            + {watch.length} watch item{watch.length === 1 ? '' : 's'} for the investigation agents
          </p>
        )}
      </section>
    </div>
  );
};

// ------------------------------------------------------------------------------------- emulation
const EmulationWorkbench: React.FC<{ threat: ThreatDetail; surface: EmulationSurface; selectedId: string | null; onSelect: (id: string) => void }> = ({
  threat,
  surface,
  selectedId,
  onSelect,
}) => {
  const queryClient = useQueryClient();
  const { addToast } = useNotificationStore();
  const user = useAuthStore((s) => s.user);
  const isAdmin = user?.role === 'admin';
  const canRun = isAdmin || user?.role === 'analyst';

  const versions = threat.emulations.filter((e) => e.surface === surface);
  const fallback =
    versions.find((v) => v.status === 'AWAITING_APPROVAL') ?? versions.find((v) => v.status === 'APPROVED') ?? versions[0];
  const current: EmulationSummary | undefined = versions.find((v) => v.id === selectedId) ?? fallback;

  const { data: emu, isLoading } = useQuery({
    queryKey: ['emulation', current?.id],
    queryFn: () => api.getEmulation(current!.id),
    enabled: !!current,
  });

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  const [instruction, setInstruction] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [results, setResults] = useState<Record<string, EmulationRunResult>>({});

  useEffect(() => {
    setEditing(false);
    setNote('');
  }, [current?.id]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['threat'] });
    queryClient.invalidateQueries({ queryKey: ['threats'] });
    queryClient.invalidateQueries({ queryKey: ['pipelineRuns'] });
    queryClient.invalidateQueries({ queryKey: ['emulation', current?.id] });
    // the floor's and simulators' attack lists only offer approved emulations
    queryClient.invalidateQueries({ queryKey: ['weblogScenarios'] });
    queryClient.invalidateQueries({ queryKey: ['simulatorScenarios'] });
  };
  const fail = (title: string) => (e: Error) => addToast({ type: 'error', title, message: e.message });

  const run = useMutation({
    mutationFn: () => api.runEmulation(current!.id, { count: 80 }),
    onSuccess: (r) => {
      setResults((m) => ({ ...m, [r.emulation_id]: r }));
      queryClient.invalidateQueries({ queryKey: ['emulation', current?.id] });
    },
    onError: fail('Sandbox run failed'),
  });
  const save = useMutation({
    mutationFn: () =>
      api.saveEmulationEdit(threat.id, { surface, code: draft, change_note: note, base_id: current?.id ?? null, rate_per_second: current?.rate_per_second }),
    onSuccess: () => {
      setEditing(false);
      addToast({ type: 'success', title: 'Edit saved', message: 'Verifying in the sandbox. The new version will wait for approval.' });
      refresh();
    },
    onError: fail('Could not save the edit'),
  });
  const rewrite = useMutation({
    mutationFn: () => api.rewriteEmulation(current!.id, instruction.trim()),
    onSuccess: () => {
      setInstruction('');
      addToast({ type: 'success', title: 'Rewrite requested', message: 'The AI is rewriting and verifying the emulation.' });
      refresh();
    },
    onError: fail('Could not start the rewrite'),
  });
  const approve = useMutation({
    mutationFn: () => api.approveEmulation(current!.id, reviewNote),
    onSuccess: (e) => {
      setReviewNote('');
      addToast({ type: 'success', title: `v${e.version} approved`, message: 'Simulators now run this emulation.' });
      refresh();
    },
    onError: fail('Approval failed'),
  });
  const reject = useMutation({
    mutationFn: () => api.rejectEmulation(current!.id, reviewNote),
    onSuccess: (e) => {
      setReviewNote('');
      addToast({ type: 'info', title: `v${e.version} rejected`, message: 'It will not be used by the simulators.' });
      refresh();
    },
    onError: fail('Rejection failed'),
  });

  if (versions.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-white/10 p-6 text-center text-xs text-neutral-400">
        No {surface.toLowerCase()} emulation yet.
        {isAdmin && threat.kind === 'ATTACK' && ' Use “Rebuild with AI” to have the Emulation Engineer write one.'}
      </div>
    );
  }
  if (!current) return null;

  const result = results[current.id];
  const verification = emu?.verification;
  const sample = emu?.sample_output ?? [];
  const pending = current.status === 'AWAITING_APPROVAL';

  return (
    <div className="space-y-3">
      {/* Versions */}
      <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Emulation versions">
        {versions.map((v) => (
          <button
            key={v.id}
            type="button"
            role="tab"
            aria-selected={v.id === current.id}
            onClick={() => onSelect(v.id)}
            className={clsx(
              'flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] transition-colors',
              v.id === current.id ? 'border-indigo-500/50 bg-indigo-500/10 text-white' : 'border-white/[0.08] text-neutral-400 hover:text-white'
            )}
          >
            <span className="font-mono">v{v.version}</span>
            <EmulationStatusBadge status={v.status} />
          </button>
        ))}
      </div>

      {/* Header + approval */}
      <div className={clsx('rounded-xl border p-3', pending ? 'border-[#fbb315]/40 bg-[#fbb315]/[0.05]' : 'border-white/[0.06] bg-panel')}>
        <div className="flex flex-wrap items-center gap-2">
          <Code2 className="w-4 h-4 text-indigo-300" aria-hidden />
          <span className="text-sm font-semibold text-white">{current.name}</span>
          <span className="font-mono text-[11px] text-neutral-500">v{current.version}</span>
          <EmulationStatusBadge status={current.status} />
          <span className="text-[11px] text-neutral-400">
            by {authorLabel(current.authored_by)} · {new Date(current.created_at).toLocaleString()}
          </span>
          <span className="ml-auto text-[10px] font-mono text-neutral-500" title="Records per second at full intensity">
            {current.rate_per_second}/s
          </span>
        </div>
        {current.description && <p className="mt-1 text-[11px] text-neutral-400">{current.description}</p>}
        {current.change_note && <p className="mt-1 text-[11px] text-neutral-300"><span className="text-neutral-500">Change: </span>{current.change_note}</p>}
        {current.approved_by && current.status !== 'AWAITING_APPROVAL' && (
          <p className="mt-1 text-[10px] text-neutral-500">
            {current.status === 'REJECTED' ? 'Rejected' : 'Approved'} by {current.approved_by}
            {current.approved_at ? ` · ${new Date(current.approved_at).toLocaleString()}` : ''}
            {current.review_note ? ` · “${current.review_note}”` : ''}
          </p>
        )}
        {pending && (
          <div className="mt-3 rounded-lg border border-[#fbb315]/30 bg-black/20 p-2.5" data-testid="approval-gate">
            <p className="text-[11px] text-[#fdd27a] flex items-center gap-1.5">
              <ShieldQuestion className="w-3.5 h-3.5" aria-hidden />
              This version passed verification. Review the code and its output below; simulators run it only after an administrator approves it.
            </p>
            {isAdmin ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  placeholder="Review note (optional)"
                  aria-label="Review note"
                  className="flex-1 min-w-[180px] rounded-md bg-panel-2 border border-white/[0.08] px-2 py-1 text-xs text-neutral-200 focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => approve.mutate()}
                  disabled={approve.isPending}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-medium text-on-accent bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50"
                >
                  <BadgeCheck className="w-3.5 h-3.5" /> Approve &amp; publish
                </button>
                <button
                  type="button"
                  onClick={() => reject.mutate()}
                  disabled={reject.isPending}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-medium text-neutral-200 border border-white/[0.12] hover:bg-white/[0.06] disabled:opacity-50"
                >
                  <ThumbsDown className="w-3.5 h-3.5" /> Reject
                </button>
              </div>
            ) : (
              <p className="mt-1 text-[10px] text-neutral-500">Waiting for an administrator.</p>
            )}
          </div>
        )}
      </div>

      {verification && (
        <section aria-label="Verification">
          <h4 className="text-xs font-semibold text-white mb-1.5">Verification</h4>
          <VerificationReport verification={verification} />
        </section>
      )}

      {/* Code */}
      <section aria-label="Code and actions" className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="text-xs font-semibold text-white">Code</h4>
          <span className="text-[10px] text-neutral-500">
            Generates synthetic {surface === 'WEB' ? 'access-log records' : 'security events'} for the lab. Runs only in the sandbox.
          </span>
          <div className="ml-auto flex flex-wrap gap-1.5">
            {canRun && !editing && (
              <button
                type="button"
                onClick={() => run.mutate()}
                disabled={run.isPending}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium text-on-accent bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50"
              >
                <Play className={clsx('w-3.5 h-3.5', run.isPending && 'animate-pulse')} /> {run.isPending ? 'Running…' : 'Run in sandbox'}
              </button>
            )}
            {isAdmin && !editing && (
              <button
                type="button"
                onClick={() => {
                  setDraft(emu?.code ?? '');
                  setEditing(true);
                }}
                disabled={!emu}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] text-neutral-200 border border-white/[0.12] hover:bg-white/[0.06] disabled:opacity-50"
              >
                <Pencil className="w-3.5 h-3.5" /> Edit
              </button>
            )}
          </div>
        </div>
        {isLoading || !emu ? (
          <SkeletonLoader className="h-64 w-full" />
        ) : editing ? (
          <div className="space-y-2">
            <CodeEditor label="Edit emulation code" value={draft} onChange={setDraft} errorLine={result?.error_line} />
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="What did you change? (optional)"
                aria-label="Change note"
                className="flex-1 min-w-[200px] rounded-md bg-panel-2 border border-white/[0.08] px-2 py-1 text-xs text-neutral-200 focus:outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                onClick={() => save.mutate()}
                disabled={save.isPending || draft.trim() === emu.code.trim()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-medium text-on-accent bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" /> Save as v{Math.max(...versions.map((v) => v.version)) + 1} &amp; verify
              </button>
              <button
                type="button"
                onClick={() => setDraft(emu.code)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs text-neutral-300 hover:text-white"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset
              </button>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs text-neutral-300 hover:text-white"
              >
                <X className="w-3.5 h-3.5" /> Cancel
              </button>
            </div>
            <p className="text-[10px] text-neutral-500">
              Saved edits become a new version: verified in the sandbox (no automatic AI changes), then they wait for approval.
            </p>
          </div>
        ) : (
          <CodeEditor label="Emulation code" value={emu.code} readOnly errorLine={result?.error_line} />
        )}
      </section>

      {/* AI rewrite */}
      {isAdmin && !editing && threat.kind === 'ATTACK' && (
        <form
          className="rounded-xl border border-white/[0.06] bg-panel p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (instruction.trim().length >= 3) rewrite.mutate();
          }}
        >
          <label htmlFor="rewrite-instruction" className="flex items-center gap-1.5 text-xs font-semibold text-white">
            <Bot className="w-4 h-4 text-emerald-300" aria-hidden /> Rewrite with AI
          </label>
          <p className="text-[10px] text-neutral-500 mt-0.5">
            Just say what to change. The agent already knows this threat, its detections, this code and its last results.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <input
              id="rewrite-instruction"
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              maxLength={1000}
              placeholder="e.g. rotate more attacker addresses and add a slow low-volume phase"
              className="flex-1 min-w-[240px] rounded-md bg-panel-2 border border-white/[0.08] px-2.5 py-1.5 text-xs text-neutral-200 focus:outline-none focus:border-emerald-500"
            />
            <button
              type="submit"
              disabled={rewrite.isPending || instruction.trim().length < 3}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-medium text-on-accent bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" /> Rewrite
            </button>
          </div>
        </form>
      )}

      {/* Results */}
      <section aria-label="Simulation result" className="space-y-2">
        <div className="flex items-center gap-2">
          <FlaskConical className="w-4 h-4 text-emerald-400" aria-hidden />
          <h4 className="text-xs font-semibold text-white">{result ? 'Sandbox run' : 'What the simulation looks like'}</h4>
          <span className="text-[10px] text-neutral-500">
            {result
              ? `${result.records} records in ${result.duration_ms} ms, scored against the live detections`
              : sample.length
                ? 'Sample from verification. Run it to generate a fresh batch.'
                : 'Run it to see the records it generates.'}
          </span>
        </div>
        {result && !result.ok && (
          <p role="alert" className="rounded-lg border border-[#dc3c3d]/40 bg-[#dc3c3d]/10 px-3 py-2 text-xs text-[#ff8a8b]">
            {result.error}
          </p>
        )}
        {result?.issues?.length ? (
          <ul className="text-[11px] text-[#fdd27a] list-disc list-inside">
            {result.issues.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        ) : null}
        {(result?.score ?? (verification && 'records' in (verification.score ?? {}) ? verification.score : null)) && (
          <ScoreTiles score={(result?.score ?? verification!.score) as never} operational={threat.kind !== 'ATTACK'} />
        )}
        {(result?.output ?? sample).length > 0 && (
          <RecordsTable records={result?.output ?? sample} surface={surface} threatKey={threat.key} />
        )}
        <LogsPanel logs={result?.logs ?? verification?.logs ?? []} />
      </section>
    </div>
  );
};

// ------------------------------------------------------------------------------------- detail
const ThreatDetailPane: React.FC<{ id: string; emuParam: string | null; setEmu: (id: string) => void }> = ({ id, emuParam, setEmu }) => {
  const queryClient = useQueryClient();
  const { addToast } = useNotificationStore();
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin');
  const { data: threat, isLoading, error } = useQuery({ queryKey: ['threat', id], queryFn: () => api.getThreat(id) });
  const { data: runs = [] } = usePipelineRuns({ threat_id: threat?.id, limit: 3 }, !!threat);
  const [surface, setSurface] = useState<EmulationSurface | null>(null);

  // When a background run finishes, show its newest version.
  const wasRunning = useRef(false);
  const running = runs.some((r) => r.status === 'RUNNING');
  useEffect(() => {
    if (wasRunning.current && !running) {
      queryClient.invalidateQueries({ queryKey: ['threat', id] });
      queryClient.invalidateQueries({ queryKey: ['threats'] });
      const latest = runs[0]?.summary.emulation_ids?.slice(-1)[0];
      if (latest) setEmu(latest);
    }
    wasRunning.current = running;
  }, [running]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => setSurface(null), [id]);

  const rebuild = useMutation({
    mutationFn: () => api.rebuildThreat(threat!.id),
    onSuccess: () => {
      addToast({ type: 'success', title: 'Rebuild started', message: 'The Emulation Engineer is writing and verifying new code.' });
      queryClient.invalidateQueries({ queryKey: ['pipelineRuns'] });
    },
    onError: (e: Error) => addToast({ type: 'error', title: 'Could not rebuild', message: e.message }),
  });

  if (isLoading) return <SkeletonLoader className="h-96 w-full" />;
  if (error || !threat) return <p className="text-sm text-red-300">Could not load this threat.</p>;

  const emuSurface = emuParam ? threat.emulations.find((e) => e.id === emuParam)?.surface : undefined;
  const active: EmulationSurface = surface ?? emuSurface ?? threat.surfaces[0] ?? 'WEB';

  return (
    <div className="space-y-4 min-w-0">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-bold text-white">{threat.name}</h3>
            <SourceBadge source={threat.source} />
            <SeverityBadge severity={threat.severity} />
            {threat.kind === 'OPERATIONAL' && (
              <span className="px-1.5 py-0.5 rounded border text-[10px] font-mono uppercase text-neutral-300 border-white/15">Operational</span>
            )}
          </div>
          <p className="mt-0.5 text-[11px] font-mono text-neutral-500">
            {threat.key} · {threat.category.replace(/_/g, ' ').toLowerCase()} · {threat.mitre_technique ?? 'no ATT&CK id'} · raises {threat.event_type}
          </p>
        </div>
        {isAdmin && threat.kind === 'ATTACK' && (
          <button
            type="button"
            onClick={() => rebuild.mutate()}
            disabled={rebuild.isPending || running}
            className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-neutral-200 bg-white/[0.04] border border-white/[0.1] hover:bg-white/[0.08] disabled:opacity-50"
          >
            <Hammer className="w-3.5 h-3.5" /> Rebuild with AI
          </button>
        )}
      </div>

      {runs.length > 0 && (runs[0].status === 'RUNNING' || runs[0].status === 'AWAITING_APPROVAL' || runs[0].status === 'FAILED') && (
        <PipelineRunCard run={runs[0]} compact />
      )}

      <ThreatProfile threat={threat} />

      <section className="space-y-3" aria-labelledby="emulation-title">
        <div className="flex flex-wrap items-center gap-3">
          <h4 id="emulation-title" className="text-sm font-semibold text-white">Attack emulation</h4>
          <div className="flex gap-1" role="tablist" aria-label="Telemetry surface">
            {(['WEB', 'EVENT'] as EmulationSurface[])
              .filter((s) => threat.surfaces.includes(s) || threat.emulations.some((e) => e.surface === s))
              .map((s) => (
                <button
                  key={s}
                  type="button"
                  role="tab"
                  aria-selected={active === s}
                  onClick={() => setSurface(s)}
                  className={clsx(
                    'px-2.5 py-1 rounded-md text-[11px] border',
                    active === s ? 'bg-indigo-600 border-indigo-500 text-on-accent' : 'border-white/[0.08] text-neutral-400 hover:text-white'
                  )}
                >
                  {s === 'WEB' ? 'Web access logs' : 'Security events'}
                </button>
              ))}
          </div>
        </div>
        <EmulationWorkbench threat={threat} surface={active} selectedId={emuParam} onSelect={setEmu} />
      </section>
    </div>
  );
};

// ------------------------------------------------------------------------------------- lab
export const ThreatsLab: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const { data: threats = [], isLoading } = useQuery({ queryKey: ['threats'], queryFn: () => api.getThreats(), refetchInterval: 10000 });
  const filter = (params.get('filter') as Filter) || 'all';
  const selected = params.get('threat') ?? undefined;

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => (v == null ? next.delete(k) : next.set(k, v)));
    setParams(next, { replace: true });
  };

  // Default selection: something awaiting approval, else the first threat.
  useEffect(() => {
    if (!selected && threats.length) {
      const pick = threats.find((t) => t.pending_approval > 0) ?? threats[0];
      update({ threat: pick.key });
    }
  }, [selected, threats.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const pending = threats.reduce((n, t) => n + t.pending_approval, 0);
  const learned = threats.filter((t) => t.source === 'LEARNED').length;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: 'Threats known', value: threats.length },
          { label: 'Learned by AI', value: learned },
          { label: 'Live emulations', value: threats.reduce((n, t) => n + Object.values(t.emulations).filter((s) => s?.approved != null).length, 0) },
          { label: 'Awaiting approval', value: pending, warn: pending > 0 },
        ].map((k) => (
          <div key={k.label} className="p-3 rounded-xl bg-panel border border-white/[0.06]">
            <div className="text-[10px] uppercase tracking-wider text-neutral-500 font-mono">{k.label}</div>
            <div className={clsx('text-xl font-semibold font-mono mt-1', k.warn ? 'text-[#fdd27a]' : 'text-white')}>{k.value}</div>
          </div>
        ))}
      </div>
      {isLoading ? (
        <SkeletonLoader className="h-96 w-full" />
      ) : threats.length === 0 ? (
        <p className="p-8 text-center text-sm text-neutral-400">No threats yet. Train a knowledge document to teach SENTRIX one.</p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)] gap-4 items-start">
          <ThreatList
            threats={threats}
            selected={selected}
            onSelect={(t) => update({ threat: t.key, emu: null })}
            filter={filter}
            setFilter={(f) => update({ filter: f === 'all' ? null : f })}
          />
          {selected && <ThreatDetailPane id={selected} emuParam={params.get('emu')} setEmu={(id) => update({ emu: id })} />}
        </div>
      )}
    </div>
  );
};
