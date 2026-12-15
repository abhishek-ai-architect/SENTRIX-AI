import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { clsx } from 'clsx';
import { Check, Crosshair, Loader2, ShieldCheck, X } from 'lucide-react';
import { PremiumModal } from '@/components/ui/PremiumModal';
import { api } from '@/services/api/apiClient';
import { useAuthStore } from '@/stores/authStore';
import { useNotificationStore } from '@/stores/notificationStore';

const pct = (v: number | null | undefined) => (v == null ? '–' : `${Math.round(v * 100)}%`);

/**
 * The approval gate, on the Agent Floor: review the AI-written emulation (code, sandbox checks,
 * detection recall, sample output) and approve or reject it without leaving the page. Only an
 * administrator can decide; once approved it can be simulated right away.
 */
export const ApprovalReviewModal: React.FC<{
  threatId: string | null;
  onClose: () => void;
  onSimulate: (key: string, name: string, surface?: 'WEB' | 'EVENT') => void;
}> = ({ threatId, onClose, onSimulate }) => {
  const qc = useQueryClient();
  const { addToast } = useNotificationStore();
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin');
  const [note, setNote] = useState('');
  const [decided, setDecided] = useState<'approved' | 'rejected' | null>(null);
  const [surface, setSurface] = useState<'WEB' | 'EVENT' | undefined>(undefined);
  useEffect(() => {
    setNote('');
    setDecided(null);
    setSurface(undefined);
  }, [threatId]);

  const threat = useQuery({ queryKey: ['threat', threatId], queryFn: () => api.getThreat(threatId!), enabled: !!threatId });
  const pending = threat.data?.emulations.filter((e) => e.status === 'AWAITING_APPROVAL').sort((a, b) => b.version - a.version)[0] ?? null;
  const emulation = useQuery({ queryKey: ['emulation', pending?.id], queryFn: () => api.getEmulation(pending!.id), enabled: !!pending });
  useEffect(() => {
    if (pending) setSurface(pending.surface === 'EVENT' ? 'EVENT' : 'WEB');
  }, [pending]);

  const refresh = () => {
    for (const key of ['threats', 'threat', 'emulation', 'pipelineRuns', 'weblogScenarios', 'simulatorScenarios']) qc.invalidateQueries({ queryKey: [key] });
  };
  const approve = useMutation({
    mutationFn: () => api.approveEmulation(pending!.id, note || undefined),
    onSuccess: (e) => {
      setDecided('approved');
      addToast({ type: 'success', title: `v${e.version} approved`, message: 'It is live in the simulators: simulate it from the floor.' });
      refresh();
    },
    onError: (err: Error) => addToast({ type: 'error', title: 'Approval failed', message: err.message }),
  });
  const reject = useMutation({
    mutationFn: () => api.rejectEmulation(pending!.id, note || undefined),
    onSuccess: (e) => {
      setDecided('rejected');
      addToast({ type: 'info', title: `v${e.version} rejected`, message: 'The simulators will not use it.' });
      refresh();
    },
    onError: (err: Error) => addToast({ type: 'error', title: 'Rejection failed', message: err.message }),
  });

  const t = threat.data;
  const e = emulation.data;
  const v = e?.verification;
  const score = (v?.score ?? {}) as { records?: number; attack_records?: number; threat_recall?: number | null; recall?: number | null; false_alarm_rate?: number | null };
  const busy = approve.isPending || reject.isPending;

  return (
    <PremiumModal isOpen={!!threatId} onClose={onClose} title={t ? `Review: ${t.name}` : 'Review emulation'} description="AI-written attack emulation, verified in the sandbox. Nothing runs in the simulators until an administrator approves it." maxWidth="4xl">
      {threat.isLoading || (pending && emulation.isLoading) ? (
        <p className="text-[12px] text-neutral-400 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading the emulation…</p>
      ) : decided === 'approved' && t ? (
        <div className="space-y-3 text-[12.5px]">
          <p className="flex items-center gap-2 text-emerald-200"><ShieldCheck className="w-5 h-5" /> Approved. {t.name} is now live in the simulators.</p>
          <button
            type="button"
            onClick={() => {
              onSimulate(t.key, t.name, surface);
              onClose();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#ff4d4f]/15 border border-[#ff4d4f]/40 px-3 py-1.5 text-[12px] font-semibold text-[#ffb3b3] hover:bg-[#ff4d4f]/25"
          >
            <Crosshair className="w-4 h-4" /> Simulate it now and watch the team catch it
          </button>
        </div>
      ) : decided === 'rejected' ? (
        <p className="text-[12.5px] text-neutral-300">Rejected. Ask the AI to rewrite it from <Link className="text-indigo-300" to={`/knowledge/detections?tab=threats&threat=${encodeURIComponent(t?.key ?? '')}`}>Threats &amp; emulations</Link>.</p>
      ) : !pending || !e ? (
        <p className="text-[12.5px] text-neutral-400">Nothing is waiting for approval for this threat.</p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="px-1.5 py-0.5 rounded border border-[#fbb315]/40 bg-[#fbb315]/10 text-[#fdd27a] font-mono">v{e.version} · {e.surface}</span>
            <span className="text-neutral-400">by {e.authored_by}</span>
            {t?.mitre_technique && <span className="font-mono text-neutral-500">{t.mitre_technique}</span>}
            <span className="text-neutral-500">{e.attempts} attempt{e.attempts === 1 ? '' : 's'}</span>
          </div>
          {e.description && <p className="text-[12px] text-neutral-300">{e.description}</p>}
          <div className="grid grid-cols-1 md:grid-cols-[1fr_260px] gap-3">
            <pre className="max-h-72 overflow-auto rounded-lg bg-[#0a0d16] border border-white/[0.06] p-2.5 text-[10.5px] leading-snug text-sky-100 font-mono whitespace-pre" aria-label="Emulation code">{e.code}</pre>
            <div className="space-y-2">
              <ul className="space-y-1" aria-label="Verification checks">
                {(v?.checks ?? []).map((c) => (
                  <li key={c.name} className="flex items-start gap-2 text-[11px]">
                    <span className={clsx('font-mono font-bold w-3', c.status === 'pass' ? 'text-emerald-300' : c.status === 'fail' ? 'text-[#ff8a8b]' : 'text-neutral-500')}>
                      {c.status === 'pass' ? '✓' : c.status === 'fail' ? '✗' : '–'}
                    </span>
                    <span className="text-neutral-200 w-20 shrink-0">{c.name}</span>
                    <span className="text-neutral-500 truncate" title={c.detail}>{c.detail}</span>
                  </li>
                ))}
              </ul>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  ['Recall', pct(score.threat_recall ?? score.recall)],
                  ['False alarms', pct(score.false_alarm_rate)],
                  ['Records', score.records ?? '–'],
                ].map(([k, val]) => (
                  <div key={k as string} className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-2 py-1">
                    <div className="text-[9px] uppercase text-neutral-500">{k}</div>
                    <div className="text-[13px] font-semibold text-white">{val}</div>
                  </div>
                ))}
              </div>
              {e.sample_output.length > 0 && (
                <div>
                  <div className="text-[9.5px] font-mono uppercase text-neutral-500 mb-0.5">Sample output ({e.sample_output.length})</div>
                  <ul className="max-h-24 overflow-auto rounded bg-[#0a0d16] border border-white/[0.06] p-1.5 space-y-0.5">
                    {e.sample_output.slice(0, 8).map((r, i) => (
                      <li key={i} className={clsx('text-[9.5px] font-mono truncate', r.detections?.length ? 'text-[#ff8a85]' : 'text-neutral-400')}>
                        {String(r.method ?? r.event_type ?? '')} {String(r.path ?? r.description ?? '')} {String(r.status ?? '')}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
          {v?.passed === false && (
            <p role="alert" className="text-[11.5px] text-[#ff8f8f]">Verification did not pass ({v.failure ?? 'a check failed'}): this is the best attempt, saved for your review. Approving it publishes it anyway.</p>
          )}
          {isAdmin ? (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <input
                value={note}
                onChange={(ev) => setNote(ev.target.value)}
                placeholder="Review note (optional)"
                aria-label="Review note"
                className="flex-1 min-w-[200px] bg-[#181D29] border border-white/[0.08] text-xs text-neutral-200 rounded-lg px-2.5 py-2 focus:outline-none focus:border-indigo-500"
              />
              <button type="button" disabled={busy} onClick={() => reject.mutate()} className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-3 py-2 text-[12px] text-neutral-200 hover:border-[#ff6b6e]/60 hover:text-white disabled:opacity-50">
                {reject.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />} Reject
              </button>
              <button type="button" disabled={busy} onClick={() => approve.mutate()} className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 border border-emerald-500/50 px-3 py-2 text-[12px] font-semibold text-emerald-100 hover:bg-emerald-500/30 disabled:opacity-50">
                {approve.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Approve &amp; publish
              </button>
            </div>
          ) : (
            <p className="text-[11.5px] text-[#fdd27a]">Only an administrator can approve or reject emulations.</p>
          )}
        </div>
      )}
    </PremiumModal>
  );
};
