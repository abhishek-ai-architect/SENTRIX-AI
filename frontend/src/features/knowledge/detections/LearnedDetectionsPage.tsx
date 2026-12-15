import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  BadgeCheck,
  ChevronDown,
  Crosshair,
  Eye,
  FlaskConical,
  Gauge,
  Fingerprint,
  Radar,
  RefreshCw,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Swords,
} from 'lucide-react';
import { clsx } from 'clsx';
import { SearchInput } from '@/components/ui/SearchInput';
import { SkeletonLoader } from '@/components/ui/SkeletonLoader';
import { api } from '@/services/api/apiClient';
import { useAuthStore } from '@/stores/authStore';
import type { LearnedDetection, PatternKind, PatternStatus, ThreatPattern } from '@/types';
import { ThreatsLab } from '../threats/ThreatsLab';

export const KIND_META: Record<PatternKind, { label: string; icon: React.ElementType; hint: string; tone: string }> = {
  SIGNATURE: { label: 'Signature', icon: Fingerprint, hint: 'Regex over a log field', tone: 'text-sky-300 border-sky-500/30 bg-sky-500/10' },
  IOC: { label: 'IOC', icon: Crosshair, hint: 'Indicator of compromise', tone: 'text-fuchsia-300 border-fuchsia-500/30 bg-fuchsia-500/10' },
  THRESHOLD: { label: 'Threshold', icon: Gauge, hint: 'N matching requests per source per window', tone: 'text-indigo-300 border-indigo-500/30 bg-indigo-500/10' },
  WATCH: { label: 'Watch', icon: Eye, hint: 'Investigation guidance for the agents', tone: 'text-neutral-300 border-white/15 bg-white/[0.04]' },
};

// Status palette (paired with a label, never colour alone)
const SEVERITY_TONE: Record<string, string> = {
  CRITICAL: 'text-[#ff8a8b] border-[#dc3c3d]/40 bg-[#dc3c3d]/10',
  HIGH: 'text-[#f8b08d] border-[#f18a59]/40 bg-[#f18a59]/10',
  MEDIUM: 'text-[#fdd27a] border-[#fbb315]/40 bg-[#fbb315]/10',
  LOW: 'text-[#7fd98b] border-[#0aac23]/40 bg-[#0aac23]/10',
  INFO: 'text-neutral-300 border-white/15 bg-white/[0.04]',
};

const STATUS_META: Record<PatternStatus, { label: string; tone: string }> = {
  ACTIVE: { label: 'Active', tone: 'text-[#7fd98b]' },
  DISABLED: { label: 'Disabled', tone: 'text-neutral-500' },
  NOISY: { label: 'Suppressed (noisy)', tone: 'text-[#fdd27a]' },
};

const KINDS: ('' | PatternKind)[] = ['', 'SIGNATURE', 'IOC', 'THRESHOLD', 'WATCH'];

export const SeverityBadge: React.FC<{ severity: string }> = ({ severity }) => (
  <span className={clsx('px-1.5 py-0.5 rounded border text-[10px] font-mono uppercase', SEVERITY_TONE[severity] ?? SEVERITY_TONE.INFO)}>
    {severity}
  </span>
);

export const KindBadge: React.FC<{ kind: PatternKind }> = ({ kind }) => {
  const meta = KIND_META[kind];
  const Icon = meta.icon;
  return (
    <span title={meta.hint} className={clsx('inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono uppercase', meta.tone)}>
      <Icon className="w-3 h-3" aria-hidden />
      {meta.label}
    </span>
  );
};

export const ConfidenceMeter: React.FC<{ value: number; tp?: number; fp?: number }> = ({ value, tp, fp }) => (
  <div className="min-w-[88px]" title={tp != null ? `${tp} confirmed · ${fp} false positive` : undefined}>
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-xs font-mono text-white">{Math.round(value * 100)}%</span>
      {tp != null && (
        <span className="text-[10px] font-mono text-neutral-500">
          {tp}✓ {fp}✗
        </span>
      )}
    </div>
    <div className="mt-1 h-1 rounded-full bg-white/[0.06] overflow-hidden">
      <div className="h-full rounded-full bg-indigo-400" style={{ width: `${Math.round(value * 100)}%` }} />
    </div>
  </div>
);

const LIFECYCLE = [
  { icon: Sparkles, title: 'Learn', text: 'Training reads each document like a detection engineer: log signatures, IOCs, thresholds, what to watch.' },
  { icon: FlaskConical, title: 'Validate', text: 'Every regex is checked for safety and replayed on known-good traffic; noisy ones are rejected.' },
  { icon: ScanSearch, title: 'Detect', text: 'Active patterns run on every log line and event in microseconds, URL-decoded first.' },
  { icon: ShieldAlert, title: 'Escalate', text: 'A hit becomes a security event, correlated into an incident and triaged by the agents.' },
  { icon: BadgeCheck, title: 'Improve', text: 'Analyst verdicts move each pattern’s confidence; repeat false positives are suppressed.' },
];

export const LearnedDetectionsPage: React.FC = () => {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const canEdit = user?.role === 'admin' || user?.role === 'analyst';
  const [kind, setKind] = useState<'' | PatternKind>('');
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [probe, setProbe] = useState("GET /api/products?id=1'+UNION+SELECT+NULL-- sqlmap/1.8");
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'threats' ? 'threats' : 'patterns';
  const { data: threats = [] } = useQuery({ queryKey: ['threats'], queryFn: () => api.getThreats(), refetchInterval: 10000 });
  const pendingApproval = threats.reduce((n, t) => n + t.pending_approval, 0);
  const setTab = (t: 'patterns' | 'threats') => setParams(t === 'threats' ? { tab: 'threats' } : {}, { replace: true });

  const { data: summary } = useQuery({ queryKey: ['learningSummary'], queryFn: () => api.getLearningSummary(), refetchInterval: 10000 });
  const { data: patterns = [], isLoading } = useQuery({
    queryKey: ['learnedPatterns'],
    queryFn: () => api.getLearnedPatterns(),
    refetchInterval: 10000,
  });

  const toggle = useMutation({
    mutationFn: (p: ThreatPattern) => api.updateLearnedPattern(p.id, p.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['learnedPatterns'] });
      queryClient.invalidateQueries({ queryKey: ['learningSummary'] });
    },
  });
  const relearn = useMutation({
    mutationFn: () => api.relearnPatterns(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['learnedPatterns'] });
      queryClient.invalidateQueries({ queryKey: ['learningSummary'] });
    },
  });
  const test = useMutation({ mutationFn: (text: string) => api.testLearnedPatterns(text) });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return patterns.filter(
      (p) =>
        (!kind || p.kind === kind) &&
        (!q ||
          p.name.toLowerCase().includes(q) ||
          p.pattern.toLowerCase().includes(q) ||
          (p.mitre_technique ?? '').toLowerCase().includes(q) ||
          (p.document_title ?? '').toLowerCase().includes(q))
    );
  }, [patterns, kind, search]);

  const maxTechnique = Math.max(1, ...(summary?.techniques ?? []).map((t) => t.patterns));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link to="/knowledge" className="inline-flex items-center gap-1 text-[11px] text-neutral-500 hover:text-neutral-300 mb-1">
            <ArrowLeft className="w-3 h-3" /> Knowledge base
          </Link>
          <div className="flex items-center gap-2">
            <Radar className="w-5 h-5 text-emerald-400" />
            <h2 className="text-lg font-bold text-white">Learned Detections</h2>
          </div>
          <p className="text-xs text-neutral-400 mt-0.5 max-w-3xl">
            Detection logic SENTRIX distilled from its trained knowledge. These patterns watch the live log stream and
            incoming events, flag threats the moment they appear, and get sharper with every analyst verdict. Each
            threat also gets an AI-written attack emulation you can read, run and approve.
          </p>
        </div>
        {user?.role === 'admin' && tab === 'patterns' && (
          <button
            type="button"
            onClick={() => relearn.mutate()}
            disabled={relearn.isPending}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-neutral-200 bg-white/[0.04] border border-white/[0.1] hover:bg-white/[0.08] disabled:opacity-50"
          >
            <RefreshCw className={clsx('w-4 h-4', relearn.isPending && 'animate-spin')} />
            Relearn from all documents
          </button>
        )}
      </div>
      <div className="flex items-center gap-1 border-b border-white/[0.06]" role="tablist" aria-label="Learned detections views">
        {([
          { key: 'patterns', label: 'Detection patterns', icon: Fingerprint },
          { key: 'threats', label: 'Threats & emulations', icon: Swords },
        ] as const).map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={clsx(
              'inline-flex items-center gap-1.5 px-3 py-2 -mb-px border-b-2 text-xs font-medium transition-colors',
              tab === key ? 'border-emerald-400 text-white' : 'border-transparent text-neutral-400 hover:text-white'
            )}
          >
            <Icon className="w-3.5 h-3.5" aria-hidden />
            {label}
            {key === 'threats' && pendingApproval > 0 && (
              <span className="ml-1 px-1.5 rounded-full bg-[#fbb315]/20 text-[#fdd27a] text-[10px] font-mono" title="Emulations awaiting approval">
                {pendingApproval}
              </span>
            )}
          </button>
        ))}
      </div>

      {tab === 'threats' ? (
        <ThreatsLab />
      ) : (
      <>
      {relearn.isSuccess && (
        <p role="status" className="text-xs text-emerald-300">
          Relearned {relearn.data.patterns} patterns from {relearn.data.documents} documents (analyst track records kept).
        </p>
      )}

      {/* Lifecycle */}
      <ol className="grid grid-cols-1 md:grid-cols-5 gap-2" aria-label="How a learned detection works">
        {LIFECYCLE.map(({ icon: Icon, title, text }, i) => (
          <li key={title} className="relative p-3 rounded-xl bg-[#12151E] border border-white/[0.06]">
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <span className="w-5 h-5 rounded-full bg-emerald-500/15 text-emerald-300 text-[10px] font-mono flex items-center justify-center">
                {i + 1}
              </span>
              <Icon className="w-3.5 h-3.5 text-emerald-300" aria-hidden />
              {title}
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-neutral-400">{text}</p>
          </li>
        ))}
      </ol>

      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
        {[
          { label: 'Active in matcher', value: summary?.live_matcher.active },
          { label: 'Signatures', value: summary?.by_kind.SIGNATURE ?? 0 },
          { label: 'IOCs', value: summary?.by_kind.IOC ?? 0 },
          { label: 'Thresholds', value: summary?.by_kind.THRESHOLD ?? 0 },
          { label: 'Watch items', value: summary?.by_kind.WATCH ?? 0 },
          { label: 'Hits', value: summary?.hits },
          {
            label: 'Analyst verdicts',
            value: summary ? `${summary.true_positives}✓ ${summary.false_positives}✗` : undefined,
          },
        ].map(({ label, value }) => (
          <div key={label} className="p-3 rounded-xl bg-[#12151E] border border-white/[0.06]">
            <div className="text-[10px] uppercase tracking-wider text-neutral-500 font-mono">{label}</div>
            <div className="text-xl font-semibold font-mono mt-1 text-white">
              {value == null ? '—' : typeof value === 'number' ? value.toLocaleString('en-US') : value}
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        {/* Test a log line */}
        <section className="lg:col-span-3 p-4 rounded-xl bg-[#12151E] border border-white/[0.06]" aria-labelledby="probe-title">
          <h3 id="probe-title" className="flex items-center gap-2 text-sm font-semibold text-white">
            <FlaskConical className="w-4 h-4 text-emerald-400" /> Test a log line
          </h3>
          <p className="text-[11px] text-neutral-500 mt-0.5">
            Paste an access-log line, request or payload to see which learned detections would fire.
          </p>
          <form
            className="mt-3 flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (probe.trim()) test.mutate(probe.trim());
            }}
          >
            <textarea
              value={probe}
              onChange={(e) => setProbe(e.target.value)}
              rows={2}
              aria-label="Log line to test"
              className="w-full rounded-lg bg-[#0E1118] border border-white/[0.08] px-3 py-2 font-mono text-xs text-neutral-200 focus:outline-none focus:border-emerald-500"
            />
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={test.isPending || !probe.trim()}
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50"
              >
                Run detections
              </button>
              {test.data && (
                <span className="text-[11px] text-neutral-500">
                  {test.data.detections.length} of {test.data.patterns_evaluated} patterns fired
                </span>
              )}
            </div>
          </form>
          {test.isError && (
            <p role="alert" className="mt-2 text-xs text-red-300">
              {(test.error as Error).message}
            </p>
          )}
          {test.data && (
            <div className="mt-3 space-y-1.5" aria-live="polite">
              {test.data.detections.length === 0 ? (
                <p className="flex items-center gap-1.5 text-xs text-neutral-400">
                  <ShieldCheck className="w-4 h-4 text-[#0aac23]" /> No learned detection fires on this line.
                </p>
              ) : (
                test.data.detections.map((d: LearnedDetection) => (
                  <div key={d.pattern_id} className="flex flex-wrap items-center gap-2 rounded-lg bg-black/20 border border-white/[0.05] px-2.5 py-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-[#f18a59]" aria-hidden />
                    <span className="text-xs text-white">{d.name}</span>
                    <KindBadge kind={d.kind} />
                    <SeverityBadge severity={d.severity} />
                    {d.mitre_technique && <span className="text-[10px] font-mono text-indigo-300">{d.mitre_technique}</span>}
                    <span className="ml-auto text-[10px] font-mono text-neutral-400" title="Matched text">
                      “{d.matched}”
                    </span>
                  </div>
                ))
              )}
              <p className="text-[10px] text-neutral-600">{test.data.note}</p>
            </div>
          )}
        </section>

        {/* Technique coverage */}
        <section className="lg:col-span-2 p-4 rounded-xl bg-[#12151E] border border-white/[0.06]" aria-labelledby="coverage-title">
          <h3 id="coverage-title" className="text-sm font-semibold text-white">ATT&CK coverage</h3>
          <p className="text-[11px] text-neutral-500 mt-0.5">Learned patterns per technique, and how often they fired.</p>
          <ul className="mt-3 space-y-2">
            {(summary?.techniques ?? []).slice(0, 10).map((t) => (
              <li key={t.technique ?? 'none'} className="text-xs">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-mono text-indigo-300">{t.technique ?? 'n/a'}</span>
                  <span className="text-[10px] text-neutral-500 truncate">{t.category.replace(/_/g, ' ').toLowerCase()}</span>
                  <span className="ml-auto font-mono text-neutral-300">
                    {t.patterns} <span className="text-neutral-600">· {t.hits.toLocaleString('en-US')} hits</span>
                  </span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-white/[0.05] overflow-hidden">
                  <div className="h-full rounded-full bg-emerald-400/80" style={{ width: `${(t.patterns / maxTechnique) * 100}%` }} />
                </div>
              </li>
            ))}
            {summary && summary.techniques.length === 0 && (
              <li className="text-xs text-neutral-500">Nothing learned yet. Train a document to create detections.</li>
            )}
          </ul>
        </section>
      </div>

      {/* Pattern table */}
      <section className="rounded-xl bg-[#12151E] border border-white/[0.06]" aria-labelledby="patterns-title">
        <div className="flex flex-wrap items-center justify-between gap-3 p-3 border-b border-white/[0.06]">
          <h3 id="patterns-title" className="text-sm font-semibold text-white px-1">
            Patterns <span className="text-neutral-500 font-mono text-xs">{filtered.length}</span>
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by kind">
              {KINDS.map((k) => (
                <button
                  key={k || 'all'}
                  type="button"
                  aria-pressed={kind === k}
                  onClick={() => setKind(k)}
                  className={clsx(
                    'px-2.5 py-1 rounded-md text-[11px] border transition-colors',
                    kind === k ? 'bg-emerald-600 border-emerald-500 text-white' : 'border-white/[0.08] text-neutral-400 hover:text-white'
                  )}
                >
                  {k ? KIND_META[k].label : 'All'}
                </button>
              ))}
            </div>
            <SearchInput value={search} onChange={setSearch} placeholder="Search name, regex, technique, document..." />
          </div>
        </div>
        {isLoading ? (
          <div className="p-4 space-y-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <SkeletonLoader key={i} className="h-9 w-full" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <p className="p-8 text-center text-sm text-neutral-400">
            {patterns.length === 0 ? 'No detections learned yet: train knowledge documents to build them.' : 'No patterns match these filters.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[10px] uppercase tracking-wider text-neutral-500 font-mono">
                <tr className="border-b border-white/[0.06]">
                  <th className="px-3 py-2 font-medium">Detection</th>
                  <th className="px-3 py-2 font-medium">Kind</th>
                  <th className="px-3 py-2 font-medium">ATT&CK</th>
                  <th className="px-3 py-2 font-medium">Severity</th>
                  <th className="px-3 py-2 font-medium">Confidence</th>
                  <th className="px-3 py-2 font-medium text-right">Hits</th>
                  <th className="px-3 py-2 font-medium">Learned from</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => {
                  const open = expanded === p.id;
                  return (
                    <React.Fragment key={p.id}>
                      <tr className={clsx('border-b border-white/[0.04] align-top', p.status !== 'ACTIVE' && 'opacity-60')}>
                        <td className="px-3 py-2 max-w-[360px]">
                          <button
                            type="button"
                            onClick={() => setExpanded(open ? null : p.id)}
                            aria-expanded={open}
                            className="flex items-start gap-1.5 text-left text-white hover:text-emerald-200"
                          >
                            <ChevronDown className={clsx('w-3.5 h-3.5 mt-0.5 shrink-0 text-neutral-500 transition-transform', open && 'rotate-180')} />
                            <span>
                              <span className="block leading-snug">{p.name}</span>
                              {p.kind !== 'WATCH' && (
                                <code className="block mt-0.5 text-[10px] text-neutral-500 truncate max-w-[320px]" title={p.pattern}>
                                  {p.match_field}: {p.pattern}
                                  {p.kind === 'THRESHOLD' && ` · ≥${p.threshold_count} in ${p.threshold_window_seconds}s`}
                                </code>
                              )}
                            </span>
                          </button>
                        </td>
                        <td className="px-3 py-2"><KindBadge kind={p.kind} /></td>
                        <td className="px-3 py-2 font-mono text-indigo-300">{p.mitre_technique ?? '—'}</td>
                        <td className="px-3 py-2"><SeverityBadge severity={p.severity} /></td>
                        <td className="px-3 py-2"><ConfidenceMeter value={p.confidence} tp={p.true_positives} fp={p.false_positives} /></td>
                        <td className="px-3 py-2 text-right font-mono text-neutral-200">{p.hits.toLocaleString('en-US')}</td>
                        <td className="px-3 py-2 max-w-[200px]">
                          {p.document_id ? (
                            <Link to={`/knowledge/${p.document_id}`} className="text-indigo-300 hover:text-indigo-200 line-clamp-2">
                              {p.document_title}
                            </Link>
                          ) : (
                            <span className="text-neutral-500">analyst</span>
                          )}
                          <span className="block text-[10px] font-mono text-neutral-600 truncate">{p.learned_by}</span>
                        </td>
                        <td className="px-3 py-2">
                          {canEdit ? (
                            <button
                              type="button"
                              role="switch"
                              aria-checked={p.status === 'ACTIVE'}
                              aria-label={`${p.status === 'ACTIVE' ? 'Disable' : 'Enable'} ${p.name}`}
                              onClick={() => toggle.mutate(p)}
                              disabled={toggle.isPending && toggle.variables?.id === p.id}
                              className="flex items-center gap-2"
                            >
                              <span className={clsx('relative w-7 h-4 rounded-full transition-colors', p.status === 'ACTIVE' ? 'bg-emerald-600' : 'bg-white/10')}>
                                <span className={clsx('absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all', p.status === 'ACTIVE' ? 'left-3.5' : 'left-0.5')} />
                              </span>
                              <span className={clsx('text-[11px]', STATUS_META[p.status].tone)}>{STATUS_META[p.status].label}</span>
                            </button>
                          ) : (
                            <span className={clsx('text-[11px]', STATUS_META[p.status].tone)}>{STATUS_META[p.status].label}</span>
                          )}
                        </td>
                      </tr>
                      {open && (
                        <tr className="border-b border-white/[0.04] bg-black/20">
                          <td colSpan={8} className="px-9 py-3 text-[11px] text-neutral-300 space-y-1.5">
                            {p.kind === 'WATCH' && <p className="text-white">{p.pattern}</p>}
                            <p><span className="text-neutral-500">Why: </span>{p.rationale || '—'}</p>
                            {p.evidence && <p><span className="text-neutral-500">Evidence: </span><q>{p.evidence}</q></p>}
                            <p className="font-mono text-[10px] text-neutral-500">
                              raises {p.event_type} · prior {Math.round(p.prior_confidence * 100)}% ·{' '}
                              {p.last_matched_at ? `last hit ${new Date(p.last_matched_at).toLocaleString()}` : 'never matched'}
                              {p.enabled_note ? ` · ${p.enabled_note}` : ''}
                            </p>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      </>
      )}
    </div>
  );
};
