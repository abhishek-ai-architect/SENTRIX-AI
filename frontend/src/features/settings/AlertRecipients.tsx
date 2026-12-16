import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { AlertTriangle, Loader2, Mail, Save, Users, X } from 'lucide-react';
import { api } from '@/services/api/apiClient';
import { useNotificationStore } from '@/stores/notificationStore';
import type { AlertSeverity, EmailSettingsView, NotificationRules } from '@/types';
import { SEVERITY_ORDER, windowLabel } from './NotificationRulesCard';

export const EMAIL_RE = /^[^@\s<>"']+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const SEV_HEX: Record<AlertSeverity, string> = { CRITICAL: '#D92D20', HIGH: '#E04F16', MEDIUM: '#DC6803', LOW: '#1570EF' };
const MAX_RECIPIENTS = 25;

export interface RecipientsValue {
  recipients: string[];
  /** Priorities per address; an address missing here receives every severity. */
  severities: Record<string, AlertSeverity[]>;
}

export const recipientsFromView = (v?: EmailSettingsView): RecipientsValue => ({
  recipients: v?.recipients ?? [],
  severities: { ...(v?.recipient_severities ?? {}) },
});

const prioritiesOf = (value: RecipientsValue, email: string): AlertSeverity[] => value.severities[email] ?? SEVERITY_ORDER;

/** The severities map to save: one entry per recipient, in severity order. */
export const routingOf = (value: RecipientsValue): Record<string, AlertSeverity[]> =>
  Object.fromEntries(value.recipients.map((r) => [r, SEVERITY_ORDER.filter((s) => prioritiesOf(value, r).includes(s))]));

const splitAddresses = (raw: string) => raw.split(/[,;\s]+/).map((p) => p.trim()).filter(Boolean);

/** Type an address and press comma (or Enter, space, semicolon) to turn it into a chip; paste a list to add them all. */
export const EmailChipsInput: React.FC<{
  value: string[];
  onChange: (v: string[]) => void;
  invalid?: boolean;
  placeholder?: string;
}> = ({ value, onChange, invalid, placeholder = 'Type an email and press comma' }) => {
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const add = (raw: string) => {
    const parts = splitAddresses(raw);
    if (!parts.length) return;
    const next = [...value];
    for (const p of parts) if (!next.some((v) => v.toLowerCase() === p.toLowerCase()) && next.length < MAX_RECIPIENTS) next.push(p);
    onChange(next);
  };
  return (
    <div
      className={clsx(
        'w-full min-h-[42px] rounded-lg bg-[#0E1118] border px-2 py-1.5 flex flex-wrap gap-1.5 items-center cursor-text focus-within:border-indigo-500/60',
        invalid ? 'border-red-500/50' : 'border-white/[0.1]',
      )}
      onClick={() => inputRef.current?.focus()}
    >
      <ul className="contents" aria-label="Recipients">
        {value.map((r) => {
          const ok = EMAIL_RE.test(r);
          return (
            <li
              key={r}
              title={ok ? r : 'Not a valid email address'}
              className={clsx(
                'inline-flex items-center gap-1.5 rounded-full pl-1 pr-1.5 py-0.5 text-[11.5px] border',
                ok ? 'bg-indigo-500/15 border-indigo-400/30 text-indigo-50' : 'bg-red-500/15 border-red-400/40 text-red-100',
              )}
            >
              <span className={clsx('w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-semibold uppercase', ok ? 'bg-indigo-500/40' : 'bg-red-500/40')}>
                {r[0]}
              </span>
              {r}
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onChange(value.filter((x) => x !== r)); }}
                aria-label={`Remove ${r}`}
                className="rounded-full p-0.5 hover:bg-white/10 hover:text-white"
              >
                <X className="w-3 h-3" />
              </button>
            </li>
          );
        })}
      </ul>
      <input
        ref={inputRef}
        value={draft}
        onChange={(e) => {
          const v = e.target.value;
          const cut = Math.max(v.lastIndexOf(','), v.lastIndexOf(';'));
          if (cut >= 0) {
            add(v.slice(0, cut));
            setDraft(v.slice(cut + 1).trimStart());
          } else setDraft(v);
        }}
        onKeyDown={(e) => {
          if (['Enter', ',', ';', ' '].includes(e.key) || (e.key === 'Tab' && draft.trim())) {
            if (!draft.trim()) { if (e.key !== 'Tab' && e.key !== ' ') e.preventDefault(); return; }
            e.preventDefault();
            add(draft);
            setDraft('');
          } else if (e.key === 'Backspace' && !draft && value.length) {
            onChange(value.slice(0, -1));
          }
        }}
        onPaste={(e) => {
          const text = e.clipboardData.getData('text');
          if (/[,;\s]/.test(text.trim())) {
            e.preventDefault();
            add(text);
          }
        }}
        onBlur={() => { add(draft); setDraft(''); }}
        placeholder={value.length ? '' : placeholder}
        aria-label="Alert recipients"
        disabled={value.length >= MAX_RECIPIENTS}
        className="flex-1 min-w-[180px] bg-transparent outline-none text-[12.5px] text-neutral-100 placeholder-neutral-600 py-0.5"
      />
    </div>
  );
};

const ruleHint = (rules: NotificationRules | undefined, sev: AlertSeverity) => {
  const r = rules?.severity?.[sev];
  if (!r) return null;
  if (sev === 'CRITICAL' && rules?.critical_always) return 'Immediately';
  return r.mode === 'IMMEDIATE' ? 'Immediately' : r.mode === 'REPEATED' ? `After ${r.count} in ${windowLabel(r.window_minutes)}` : 'Off in rules';
};

/** Recipients as chips, then which alert priorities each address receives. */
export const AlertRecipientsEditor: React.FC<{
  value: RecipientsValue;
  onChange: (v: RecipientsValue) => void;
  rules?: NotificationRules;
  fallback?: string;
}> = ({ value, onChange, rules, fallback }) => {
  const invalid = value.recipients.filter((r) => !EMAIL_RE.test(r));
  const setRecipients = (recipients: string[]) => {
    const severities: Record<string, AlertSeverity[]> = {};
    for (const r of recipients) if (value.severities[r]) severities[r] = value.severities[r];
    onChange({ recipients, severities });
  };
  const toggle = (email: string, sev: AlertSeverity) => {
    const cur = prioritiesOf(value, email);
    const next = cur.includes(sev) ? cur.filter((s) => s !== sev) : SEVERITY_ORDER.filter((s) => s === sev || cur.includes(s));
    onChange({ ...value, severities: { ...value.severities, [email]: next } });
  };
  const setColumn = (sev: AlertSeverity, on: boolean) => {
    const severities = { ...value.severities };
    for (const r of value.recipients) {
      const cur = prioritiesOf(value, r);
      severities[r] = on ? SEVERITY_ORDER.filter((s) => s === sev || cur.includes(s)) : cur.filter((s) => s !== sev);
    }
    onChange({ ...value, severities });
  };
  const uncovered = SEVERITY_ORDER.filter(
    (s) => value.recipients.length > 0 && rules?.severity?.[s]?.mode !== 'OFF' && !value.recipients.some((r) => prioritiesOf(value, r).includes(s)),
  );

  return (
    <div className="space-y-3">
      <div>
        <EmailChipsInput value={value.recipients} onChange={setRecipients} invalid={invalid.length > 0} />
        <p className={clsx('mt-1 text-[10.5px]', invalid.length ? 'text-red-300' : 'text-neutral-500')}>
          {invalid.length
            ? `Not a valid email address: ${invalid.join(', ')}`
            : value.recipients.length
              ? `${value.recipients.length} recipient${value.recipients.length === 1 ? '' : 's'}. Press comma or Enter after each address; paste a list to add several.`
              : `Press comma or Enter after each address.${fallback ? ` With none, alerts go to ${fallback}.` : ''}`}
        </p>
      </div>

      {value.recipients.length > 0 && (
        <div className="rounded-lg border border-white/[0.07] overflow-x-auto">
          <table className="w-full text-[11.5px]" aria-label="Alert priorities per recipient">
            <thead>
              <tr className="bg-white/[0.02]">
                <th className="text-left font-medium text-neutral-400 px-3 py-2">Recipient</th>
                {SEVERITY_ORDER.map((s) => {
                  const all = value.recipients.every((r) => prioritiesOf(value, r).includes(s));
                  const hint = ruleHint(rules, s);
                  return (
                    <th key={s} className="px-2 py-2 text-center font-medium min-w-[92px]">
                      <button
                        type="button"
                        onClick={() => setColumn(s, !all)}
                        className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 hover:bg-white/[0.05] text-neutral-200"
                        title={all ? `Nobody receives ${s} alerts` : `Everyone receives ${s} alerts`}
                        aria-label={`${all ? 'Clear' : 'Select'} ${s} for every recipient`}
                      >
                        <span className="w-2 h-2 rounded-full" style={{ background: SEV_HEX[s] }} />
                        {s}
                      </button>
                      {hint && <div className={clsx('text-[9.5px] font-normal mt-0.5', hint === 'Off in rules' ? 'text-neutral-600' : 'text-neutral-500')}>{hint}</div>}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {value.recipients.map((r) => (
                <tr key={r} className="border-t border-white/[0.05]">
                  <td className={clsx('px-3 py-1.5 truncate max-w-[260px]', EMAIL_RE.test(r) ? 'text-neutral-200' : 'text-red-300')}>{r}</td>
                  {SEVERITY_ORDER.map((s) => {
                    const on = prioritiesOf(value, r).includes(s);
                    return (
                      <td key={s} className="text-center py-1.5">
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => toggle(r, s)}
                          aria-label={`${r} receives ${s} alerts`}
                          className="w-4 h-4 cursor-pointer"
                          style={{ accentColor: SEV_HEX[s] }}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {uncovered.length > 0 && (
        <p className="text-[11px] text-amber-200 flex items-center gap-1.5" role="note">
          <AlertTriangle className="w-3.5 h-3.5" /> Nobody receives {uncovered.join(', ')} alerts: they are recorded as skipped.
        </p>
      )}
    </div>
  );
};

/** The saved recipients, editable in place (saved without a new SMTP test). */
export const AlertRecipientsCard: React.FC<{ view: EmailSettingsView }> = ({ view }) => {
  const qc = useQueryClient();
  const { addToast } = useNotificationStore();
  const initial = useMemo(() => recipientsFromView(view), [view]);
  const [value, setValue] = useState<RecipientsValue>(initial);
  useEffect(() => setValue(initial), [initial]);
  const dirty = JSON.stringify(routingOf(value)) !== JSON.stringify(routingOf(initial));
  const invalid = value.recipients.some((r) => !EMAIL_RE.test(r));
  const save = useMutation({
    mutationFn: () => api.saveEmailRecipients(value.recipients, routingOf(value)),
    onSuccess: (v) => {
      qc.setQueryData(['emailSettings'], v);
      addToast({ type: 'success', title: 'Recipients saved', message: `${v.recipients?.length ?? 0} addresses receive alert emails.` });
    },
    onError: (e: Error) => addToast({ type: 'error', title: 'Could not save the recipients', message: e.message }),
  });
  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#12151E] p-4 space-y-3" aria-label="Alert recipients">
      <div className="flex items-start gap-2.5">
        <Users className="w-4 h-4 text-indigo-300 mt-0.5" />
        <div>
          <h4 className="text-[12.5px] font-semibold text-white">Alert recipients</h4>
          <p className="text-[11.5px] text-neutral-400">Who receives alert emails, and which priorities each address gets. When an alert goes out, only the addresses ticked for its severity receive it.</p>
        </div>
      </div>
      <AlertRecipientsEditor value={value} onChange={setValue} rules={view.rules} />
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => save.mutate()}
          disabled={!dirty || invalid || !value.recipients.length || save.isPending}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-40"
        >
          {save.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save recipients
        </button>
        {dirty && (
          <button type="button" onClick={() => setValue(initial)} className="rounded-lg border border-white/[0.1] px-3 py-1.5 text-[12px] text-neutral-300 hover:text-white">
            Cancel
          </button>
        )}
        {!value.recipients.length && <span className="text-[10.5px] text-amber-200">Add at least one address.</span>}
        {!dirty && value.recipients.length > 0 && (
          <span className="text-[10.5px] text-neutral-500 inline-flex items-center gap-1"><Mail className="w-3 h-3" /> Use “Send test email” above to check new addresses.</span>
        )}
      </div>
    </section>
  );
};
