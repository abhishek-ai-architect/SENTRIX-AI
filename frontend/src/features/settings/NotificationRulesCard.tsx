import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { BellRing, Info, Loader2, Pencil, Plus, RotateCcw, ShieldAlert, Trash2 } from 'lucide-react';
import { api } from '@/services/api/apiClient';
import { useNotificationStore } from '@/stores/notificationStore';
import type { AlertSeverity, EmailSettingsView, NotificationMode, NotificationRule, NotificationRules, ThreatNotificationRule } from '@/types';

export const SEVERITY_ORDER: AlertSeverity[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];

export const DEFAULT_RULES: NotificationRules = {
  severity: {
    CRITICAL: { mode: 'IMMEDIATE', count: 1, window_minutes: 15 },
    HIGH: { mode: 'IMMEDIATE', count: 3, window_minutes: 30 },
    MEDIUM: { mode: 'REPEATED', count: 5, window_minutes: 60 },
    LOW: { mode: 'OFF', count: 20, window_minutes: 120 },
  },
  threats: [],
  cooldown_minutes: 60,
  critical_always: true,
};

const SEV_STYLE: Record<AlertSeverity, string> = {
  CRITICAL: 'bg-red-500/15 text-red-200 border-red-500/40',
  HIGH: 'bg-orange-500/15 text-orange-200 border-orange-500/40',
  MEDIUM: 'bg-amber-500/15 text-amber-200 border-amber-500/40',
  LOW: 'bg-sky-500/15 text-sky-200 border-sky-500/40',
};
const MODES: { id: NotificationMode; label: string }[] = [
  { id: 'IMMEDIATE', label: 'Immediately' },
  { id: 'REPEATED', label: 'After repeats' },
  { id: 'OFF', label: "Don't email" },
];
const WINDOWS = [15, 30, 60, 120, 360, 720, 1440];

export const windowLabel = (m: number) => (m % 1440 === 0 ? `${m / 1440} day${m === 1440 ? '' : 's'}` : m % 60 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} min`);

/** The rules in words (mirrors the backend's rules_summary, shown while editing). */
export function describeRules(r: NotificationRules): string[] {
  const out: string[] = [];
  const say = (who: string, rule: NotificationRule) =>
    rule.mode === 'IMMEDIATE' ? `${who}: email immediately` : rule.mode === 'REPEATED' ? `${who}: email after ${rule.count} detections within ${windowLabel(rule.window_minutes)}` : `${who}: don't email`;
  for (const s of SEVERITY_ORDER) if (r.severity[s].mode !== 'OFF') out.push(say(`${s} incidents`, r.severity[s]));
  for (const t of r.threats) out.push(say(t.name, t));
  if (r.critical_always) out.push('CRITICAL incidents are always emailed, whatever the threat rules say');
  return out;
}

const ModePicker: React.FC<{ value: NotificationMode; onChange: (m: NotificationMode) => void; label: string }> = ({ value, onChange, label }) => (
  <div className="inline-flex rounded-lg border border-white/[0.1] p-0.5" role="radiogroup" aria-label={label}>
    {MODES.map((m) => (
      <button key={m.id} type="button" role="radio" aria-checked={value === m.id} onClick={() => onChange(m.id)}
        className={clsx('px-2.5 py-1 rounded-md text-[11px] whitespace-nowrap', value === m.id ? (m.id === 'OFF' ? 'bg-neutral-600 text-white' : 'bg-indigo-600 text-white') : 'text-neutral-400 hover:text-white')}>
        {m.label}
      </button>
    ))}
  </div>
);

const RepeatFields: React.FC<{ rule: NotificationRule; onChange: (r: NotificationRule) => void; label: string }> = ({ rule, onChange, label }) => (
  <div className="flex items-center gap-1.5 text-[11.5px] text-neutral-300">
    <input type="number" min={2} max={1000} aria-label={`${label} detections`} value={rule.count}
      onChange={(e) => onChange({ ...rule, count: Math.max(2, Math.min(1000, Number(e.target.value) || 2)) })}
      className="w-16 rounded-md bg-[#0E1118] border border-white/[0.1] px-2 py-1 text-[12px] text-neutral-100" />
    <span>detections within</span>
    <select aria-label={`${label} window`} value={rule.window_minutes} onChange={(e) => onChange({ ...rule, window_minutes: Number(e.target.value) })}
      className="rounded-md bg-[#0E1118] border border-white/[0.1] px-2 py-1 text-[12px] text-neutral-100">
      {Array.from(new Set([...WINDOWS, rule.window_minutes])).sort((a, b) => a - b).map((w) => <option key={w} value={w}>{windowLabel(w)}</option>)}
    </select>
  </div>
);

/** When SENTRIX emails: per-severity defaults plus per-threat overrides (saved without an SMTP test). */
export const NotificationRulesCard: React.FC<{ view: EmailSettingsView }> = ({ view }) => {
  const qc = useQueryClient();
  const { addToast } = useNotificationStore();
  const stored = view.rules ?? DEFAULT_RULES;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<NotificationRules>(stored);
  const [pick, setPick] = useState('');
  useEffect(() => { if (!editing) setDraft(view.rules ?? DEFAULT_RULES); }, [view.rules, editing]);
  const { data: threats = [] } = useQuery({ queryKey: ['threats'], queryFn: () => api.getThreats(), enabled: editing, staleTime: 60_000 });
  const available = useMemo(() => threats.filter((t) => !draft.threats.some((r) => r.key === t.key)), [threats, draft.threats]);

  const save = useMutation({
    mutationFn: () => api.saveNotificationRules(draft),
    onSuccess: (v) => {
      qc.setQueryData(['emailSettings'], v);
      setEditing(false);
      addToast({ type: 'success', title: 'Notification rules saved', message: 'They apply to the next incidents SENTRIX detects.' });
    },
    onError: (e: Error) => addToast({ type: 'error', title: 'Rules not saved', message: e.message }),
  });

  const setSev = (s: AlertSeverity, r: NotificationRule) => setDraft((d) => ({ ...d, severity: { ...d.severity, [s]: r } }));
  const setThreat = (i: number, r: ThreatNotificationRule) => setDraft((d) => ({ ...d, threats: d.threats.map((t, j) => (j === i ? r : t)) }));
  const addThreat = () => {
    const t = threats.find((x) => x.key === pick);
    if (!t) return;
    setDraft((d) => ({ ...d, threats: [...d.threats, { key: t.key, name: t.name, mode: 'IMMEDIATE', count: 3, window_minutes: 60 }] }));
    setPick('');
  };
  const summary = editing ? describeRules(draft) : view.rules_summary ?? describeRules(stored);

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#12151E] p-4" aria-label="Notification rules">
      <div className="flex items-start gap-2.5">
        <BellRing className="w-4 h-4 text-indigo-300 mt-0.5" />
        <div className="flex-1">
          <h4 className="text-[12.5px] font-semibold text-white">When SENTRIX emails</h4>
          <p className="text-[11.5px] text-neutral-400 mt-0.5">Serious incidents go out at once. Lower-severity threats are emailed only when they keep happening, so the inbox stays worth reading.</p>
        </div>
        {!editing && (
          <button type="button" onClick={() => setEditing(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] px-2.5 py-1.5 text-[11.5px] text-neutral-200 hover:text-white">
            <Pencil className="w-3.5 h-3.5" /> Edit rules
          </button>
        )}
      </div>

      {!editing && (
        <ul className="mt-3 space-y-1 text-[12px] text-neutral-200" aria-label="Rules in effect">
          {summary.map((l) => <li key={l} className="flex gap-2"><span className="text-indigo-300">•</span>{l}</li>)}
        </ul>
      )}

      {editing && (
        <div className="mt-4 space-y-5">
          <div>
            <div className="text-[10.5px] uppercase tracking-wide text-neutral-500 mb-2">By severity (default)</div>
            <div className="space-y-2">
              {SEVERITY_ORDER.map((s) => {
                const r = draft.severity[s];
                const locked = s === 'CRITICAL' && draft.critical_always;
                return (
                  <div key={s} className="flex flex-wrap items-center gap-3 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2">
                    <span className={clsx('w-20 text-center rounded-md border px-2 py-0.5 text-[10.5px] font-semibold', SEV_STYLE[s])}>{s}</span>
                    {locked ? (
                      <span className="text-[11.5px] text-neutral-300">Immediately (always on below)</span>
                    ) : (
                      <ModePicker value={r.mode} onChange={(m) => setSev(s, { ...r, mode: m, count: m === 'REPEATED' ? Math.max(2, r.count) : r.count })} label={`${s} rule`} />
                    )}
                    {!locked && r.mode === 'REPEATED' && <RepeatFields rule={r} onChange={(x) => setSev(s, x)} label={s} />}
                  </div>
                );
              })}
            </div>
            <label className="mt-2 flex items-center gap-2 text-[12px] text-neutral-300">
              <input type="checkbox" checked={draft.critical_always} onChange={(e) => setDraft((d) => ({ ...d, critical_always: e.target.checked }))} className="accent-indigo-500" />
              Always email CRITICAL incidents immediately, even if a threat rule says otherwise (recommended)
            </label>
          </div>

          <div>
            <div className="text-[10.5px] uppercase tracking-wide text-neutral-500 mb-2">By threat (overrides severity)</div>
            {draft.threats.length === 0 && <p className="text-[11.5px] text-neutral-500 mb-2">No threat rules. Add one to always report a threat, report it only after repeats, or mute it.</p>}
            <div className="space-y-2">
              {draft.threats.map((t, i) => (
                <div key={t.key} className="flex flex-wrap items-center gap-3 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2">
                  <span className="min-w-[160px] flex-1 text-[12px] text-neutral-100">{t.name}<span className="block font-mono text-[10px] text-neutral-500">{t.key}</span></span>
                  <ModePicker value={t.mode} onChange={(m) => setThreat(i, { ...t, mode: m, count: m === 'REPEATED' ? Math.max(2, t.count) : t.count })} label={`${t.name} rule`} />
                  {t.mode === 'REPEATED' && <RepeatFields rule={t} onChange={(x) => setThreat(i, { ...t, ...x })} label={t.name} />}
                  <button type="button" onClick={() => setDraft((d) => ({ ...d, threats: d.threats.filter((_, j) => j !== i) }))} aria-label={`Remove rule for ${t.name}`} className="text-neutral-500 hover:text-red-300"><Trash2 className="w-3.5 h-3.5" /></button>
                </div>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <select aria-label="Threat to add" value={pick} onChange={(e) => setPick(e.target.value)} className="rounded-md bg-[#0E1118] border border-white/[0.1] px-2 py-1.5 text-[12px] text-neutral-100 min-w-[240px]">
                <option value="">Choose a learned threat…</option>
                {available.map((t) => <option key={t.key} value={t.key}>{t.name} ({t.severity})</option>)}
              </select>
              <button type="button" onClick={addThreat} disabled={!pick} className="inline-flex items-center gap-1 rounded-md border border-white/[0.12] px-2.5 py-1.5 text-[11.5px] text-neutral-200 disabled:opacity-40"><Plus className="w-3.5 h-3.5" /> Add threat rule</button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[12px] text-neutral-300">
            <span>After a repeated-activity email, stay quiet for</span>
            <select aria-label="Cooldown" value={draft.cooldown_minutes} onChange={(e) => setDraft((d) => ({ ...d, cooldown_minutes: Number(e.target.value) }))}
              className="rounded-md bg-[#0E1118] border border-white/[0.1] px-2 py-1 text-[12px] text-neutral-100">
              {Array.from(new Set([...WINDOWS, draft.cooldown_minutes])).sort((a, b) => a - b).map((w) => <option key={w} value={w}>{windowLabel(w)}</option>)}
            </select>
            <span className="text-neutral-500">(at least one window)</span>
          </div>

          <div className="rounded-lg border border-indigo-500/25 bg-indigo-500/[0.06] px-3 py-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-200"><Info className="w-3.5 h-3.5" /> In words</div>
            <ul className="mt-1 space-y-0.5 text-[11.5px] text-neutral-200">{summary.map((l) => <li key={l}>• {l}</li>)}</ul>
            {!draft.critical_always && draft.threats.some((t) => t.mode === 'OFF') && (
              <p className="mt-1.5 text-[11px] text-amber-200 flex gap-1.5"><ShieldAlert className="w-3.5 h-3.5 shrink-0" /> A muted threat will not be emailed even when it is CRITICAL.</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => save.mutate()} disabled={save.isPending} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-[12px] font-semibold text-white disabled:opacity-50">
              {save.isPending && <Loader2 className="w-4 h-4 animate-spin" />} Save rules
            </button>
            <button type="button" onClick={() => { setEditing(false); setDraft(stored); }} className="rounded-lg border border-white/[0.1] px-3 py-2 text-[12px] text-neutral-300 hover:text-white">Cancel</button>
            <button type="button" onClick={() => setDraft(DEFAULT_RULES)} className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-[12px] text-neutral-400 hover:text-white"><RotateCcw className="w-3.5 h-3.5" /> Defaults</button>
          </div>
        </div>
      )}
    </section>
  );
};
