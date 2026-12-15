import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Mail,
  Pause,
  Pencil,
  Play,
  Send,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '@/services/api/apiClient';
import { useAuthStore } from '@/stores/authStore';
import { useNotificationStore } from '@/stores/notificationStore';
import type { EmailSettingsInput, EmailSettingsView, EmailTestResult, SmtpSecurity } from '@/types';
import { NotificationRulesCard } from './NotificationRulesCard';
import { EmailPreviewCard } from './EmailPreviewCard';

const PRESETS: { label: string; host: string; port: number; security: SmtpSecurity; note: string }[] = [
  { label: 'Gmail / Google Workspace', host: 'smtp.gmail.com', port: 587, security: 'STARTTLS', note: 'Use an app password (2-Step Verification required).' },
  { label: 'Microsoft 365 / Outlook', host: 'smtp.office365.com', port: 587, security: 'STARTTLS', note: 'SMTP AUTH must be enabled for the mailbox.' },
  { label: 'Amazon SES', host: 'email-smtp.us-east-1.amazonaws.com', port: 587, security: 'STARTTLS', note: 'Use SES SMTP credentials and a verified sender.' },
  { label: 'Mailgun', host: 'smtp.mailgun.org', port: 587, security: 'STARTTLS', note: 'Use the domain’s SMTP login.' },
];
const PORT_FOR: Record<SmtpSecurity, number> = { STARTTLS: 587, SSL: 465, NONE: 25 };
const EMAIL_RE = /^[^@\s<>"']+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

const empty: EmailSettingsInput = {
  host: '', port: 587, security: 'STARTTLS', username: '', password: '', from_email: '', from_name: 'SENTRIX AI',
  recipients: [], enabled: true, test_recipient: '',
};

const fromView = (v: EmailSettingsView): EmailSettingsInput => ({
  host: v.host ?? '', port: v.port ?? 587, security: v.security ?? 'STARTTLS', username: v.username ?? '', password: '',
  from_email: v.from_email ?? '', from_name: v.from_name ?? 'SENTRIX AI', recipients: v.recipients ?? [],
  enabled: v.enabled ?? true, test_recipient: '',
});

const Field: React.FC<{ label: string; hint?: string; error?: string; children: React.ReactNode; htmlFor?: string }> = ({ label, hint, error, children, htmlFor }) => (
  <div>
    <label htmlFor={htmlFor} className="block text-[11.5px] font-medium text-neutral-300 mb-1">{label}</label>
    {children}
    {error ? <p className="mt-1 text-[10.5px] text-red-300">{error}</p> : hint ? <p className="mt-1 text-[10.5px] text-neutral-500">{hint}</p> : null}
  </div>
);
const inputCls = 'w-full rounded-lg bg-[#0E1118] border border-white/[0.1] px-3 py-2 text-[12.5px] text-neutral-100 placeholder-neutral-600 focus:outline-none focus:border-indigo-500/60';

const RecipientsInput: React.FC<{ value: string[]; onChange: (v: string[]) => void; error?: string }> = ({ value, onChange, error }) => {
  const [draft, setDraft] = useState('');
  const add = (raw: string) => {
    const parts = raw.split(/[,;\s]+/).map((p) => p.trim()).filter(Boolean);
    if (!parts.length) return;
    onChange([...value, ...parts.filter((p) => !value.some((v) => v.toLowerCase() === p.toLowerCase()))]);
    setDraft('');
  };
  return (
    <div className={clsx(inputCls, 'flex flex-wrap gap-1.5 items-center py-1.5', error && 'border-red-500/50')}>
      {value.map((r) => (
        <span key={r} className={clsx('inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px]', EMAIL_RE.test(r) ? 'bg-indigo-500/15 text-indigo-100' : 'bg-red-500/15 text-red-200')}>
          {r}
          <button type="button" onClick={() => onChange(value.filter((x) => x !== r))} aria-label={`Remove ${r}`} className="hover:text-white"><X className="w-3 h-3" /></button>
        </span>
      ))}
      <input
        id="email-recipients"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (['Enter', ',', ';', ' '].includes(e.key)) {
            e.preventDefault();
            add(draft);
          } else if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1));
        }}
        onBlur={() => add(draft)}
        placeholder={value.length ? '' : 'soc-team@example.com'}
        aria-label="Recipients"
        className="flex-1 min-w-[160px] bg-transparent outline-none text-[12.5px]"
      />
    </div>
  );
};

const ResultBanner: React.FC<{ r: EmailTestResult }> = ({ r }) =>
  r.success ? (
    <div role="status" className="rounded-xl border border-emerald-500/35 bg-emerald-500/[0.08] px-3 py-2.5 flex gap-2.5 text-[12px] text-emerald-100">
      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
      <div>
        <div className="font-semibold">{r.saved ? 'Test email sent. Settings saved.' : 'Test email sent.'}</div>
        <div className="opacity-90">Delivered to {r.sent_to?.join(', ')} in {r.latency_ms} ms. Check the inbox (and spam folder).</div>
      </div>
    </div>
  ) : (
    <div role="alert" className="rounded-xl border border-red-500/40 bg-red-500/[0.08] px-3 py-2.5 flex gap-2.5 text-[12px] text-red-100">
      <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
      <div>
        <div className="font-semibold">Test failed{r.error_kind ? ` (${r.error_kind.replace('_', ' ').toLowerCase()})` : ''}. Nothing was saved.</div>
        {r.error && <div className="font-mono text-[11px] opacity-90 mt-0.5 break-all">{r.error}</div>}
        {r.hint && <div className="opacity-90 mt-1">{r.hint}</div>}
      </div>
    </div>
  );

export const EmailSettingsPage: React.FC = () => {
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin');
  const qc = useQueryClient();
  const { addToast } = useNotificationStore();
  const { data: view, isLoading, error } = useQuery({ queryKey: ['emailSettings'], queryFn: () => api.getEmailSettings(), enabled: isAdmin });
  const { data: deliveries = [] } = useQuery({ queryKey: ['emailDeliveries'], queryFn: () => api.getEmailDeliveries(), enabled: isAdmin && !!view?.configured, refetchInterval: 30_000 });
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<EmailSettingsInput>(empty);
  const [showPass, setShowPass] = useState(false);
  const [result, setResult] = useState<EmailTestResult | null>(null);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (view) {
      setForm(view.configured ? fromView(view) : empty);
      setEditing(!view.configured);
    }
  }, [view]);

  const set = <K extends keyof EmailSettingsInput>(k: K, v: EmailSettingsInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const errors: Partial<Record<keyof EmailSettingsInput, string>> = {};
  if (!form.host.trim()) errors.host = 'Required';
  if (!(form.port >= 1 && form.port <= 65535)) errors.port = '1–65535';
  if (!EMAIL_RE.test(form.from_email)) errors.from_email = 'Enter a valid email address';
  if (!form.recipients.length) errors.recipients = 'Add at least one recipient';
  else if (form.recipients.some((r) => !EMAIL_RE.test(r))) errors.recipients = 'Fix the highlighted addresses';
  if (form.username && !form.password && !view?.password_set) errors.password = 'Required with a username';
  if (form.test_recipient && !EMAIL_RE.test(form.test_recipient)) errors.test_recipient = 'Enter a valid email address';
  const valid = Object.keys(errors).length === 0;

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['emailSettings'] });
    qc.invalidateQueries({ queryKey: ['emailDeliveries'] });
  };
  const saveTest = useMutation({
    mutationFn: () => api.saveAndTestEmailSettings({ ...form, username: form.username || null, password: form.password || null, test_recipient: form.test_recipient || null }),
    onSuccess: (r) => {
      setResult(r);
      if (r.saved) {
        qc.setQueryData(['emailSettings'], r.settings);
        setEditing(false);
        refresh();
      }
    },
    onError: (e: Error) => setResult({ success: false, saved: false, error: e.message, settings: view ?? { configured: false } }),
  });
  const test = useMutation({ mutationFn: () => api.sendTestEmail(), onSuccess: (r) => { setResult(r); refresh(); }, onError: (e: Error) => addToast({ type: 'error', title: 'Test failed', message: e.message }) });
  const toggle = useMutation({ mutationFn: (on: boolean) => api.setEmailAlertsEnabled(on), onSuccess: (v) => qc.setQueryData(['emailSettings'], v) });
  const remove = useMutation({
    mutationFn: () => api.deleteEmailSettings(),
    onSuccess: () => { setResult(null); refresh(); addToast({ type: 'success', title: 'Email settings removed', message: 'Alert emails are off.' }); },
  });

  if (!isAdmin) {
    return (
      <div className="rounded-xl border border-white/[0.08] bg-[#12151E] p-6 text-[12.5px] text-neutral-300 flex gap-3">
        <ShieldCheck className="w-5 h-5 text-indigo-300" /> Only administrators can view or change email notification settings.
      </div>
    );
  }
  if (isLoading) return <div className="text-[12px] text-neutral-400 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading email settings…</div>;
  if (error) return <div role="alert" className="text-[12px] text-red-300">{(error as Error).message}</div>;

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-lg bg-indigo-600/20 border border-indigo-500/30 flex items-center justify-center"><Mail className="w-4.5 h-4.5 text-indigo-300" /></div>
        <div>
          <h3 className="text-[14px] font-semibold text-white">Email notifications</h3>
          <p className="text-[12px] text-neutral-400 mt-0.5">SENTRIX emails your team a TLP:AMBER incident alert, with the timing, defanged indicators, highlighted log lines and a link to the attack report. Emails are sent in the background by a separate worker. SMTP settings are saved only after a test email is delivered; the password is stored encrypted.</p>
        </div>
      </div>

      {result && <ResultBanner r={result} />}

      {view?.configured && !editing && (
        <section className="rounded-xl border border-white/[0.08] bg-[#12151E] p-4" aria-label="Current email settings">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={clsx('inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium', view.enabled ? 'bg-emerald-500/15 text-emerald-200 border border-emerald-500/30' : 'bg-amber-500/15 text-amber-200 border border-amber-500/30')}>
              {view.enabled ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />} {view.enabled ? 'Alerts on' : 'Alerts paused'}
            </span>
            {view.last_test_at && (
              <span className={clsx('text-[11px]', view.last_test_ok ? 'text-neutral-400' : 'text-red-300')}>
                Last test {view.last_test_ok ? 'delivered' : 'failed'} {new Date(view.last_test_at).toLocaleString()}
              </span>
            )}
            <div className="ml-auto flex flex-wrap gap-1.5">
              <button type="button" onClick={() => test.mutate()} disabled={test.isPending} className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] px-2.5 py-1.5 text-[11.5px] text-neutral-200 hover:text-white">
                {test.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />} Send test email
              </button>
              <button type="button" onClick={() => toggle.mutate(!view.enabled)} className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] px-2.5 py-1.5 text-[11.5px] text-neutral-200 hover:text-white">
                {view.enabled ? <><Pause className="w-3.5 h-3.5" /> Pause alerts</> : <><Play className="w-3.5 h-3.5" /> Resume alerts</>}
              </button>
              <button type="button" onClick={() => { setForm(fromView(view)); setEditing(true); setResult(null); }} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-2.5 py-1.5 text-[11.5px] font-semibold text-white">
                <Pencil className="w-3.5 h-3.5" /> Edit
              </button>
              <button type="button" onClick={() => window.confirm('Remove the email settings? Alert emails stop.') && remove.mutate()} className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-2.5 py-1.5 text-[11.5px] text-red-300 hover:bg-red-500/10" aria-label="Remove email settings">
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-2 mt-4 text-[12px]">
            {[
              ['SMTP server', `${view.host}:${view.port}`],
              ['Security', view.security],
              ['Username', view.username || 'none (no login)'],
              ['Password', view.password_set ? `${view.password_masked} (encrypted)` : 'none'],
              ['From', `${view.from_name} <${view.from_email}>`],
              ['Recipients', (view.recipients ?? []).join(', ')],
              ['Last changed', `${view.updated_by ?? ''} ${view.updated_at ? new Date(view.updated_at).toLocaleString() : ''}`],
            ].map(([k, v]) => (
              <div key={k} className="flex gap-3"><dt className="w-28 shrink-0 text-neutral-500">{k}</dt><dd className="text-neutral-200 break-all">{v}</dd></div>
            ))}
          </dl>
          {view.last_error && <p className="mt-3 text-[11px] text-red-300 flex gap-1.5"><AlertTriangle className="w-3.5 h-3.5" /> Last error: {view.last_error}</p>}
        </section>
      )}

      {editing && (
        <form
          onSubmit={(e) => { e.preventDefault(); setTouched(true); setResult(null); if (valid) saveTest.mutate(); }}
          className="rounded-xl border border-white/[0.08] bg-[#12151E] p-4 space-y-4"
          aria-label="Email settings form"
        >
          <div>
            <div className="text-[11px] text-neutral-500 mb-1.5">Quick fill</div>
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <button key={p.label} type="button" title={p.note} onClick={() => setForm((f) => ({ ...f, host: p.host, port: p.port, security: p.security }))}
                  className={clsx('rounded-md border px-2.5 py-1 text-[11px]', form.host === p.host ? 'border-indigo-400 bg-indigo-500/15 text-indigo-100' : 'border-white/[0.1] text-neutral-300 hover:text-white')}>
                  {p.label}
                </button>
              ))}
            </div>
            {PRESETS.find((p) => p.host === form.host) && <p className="mt-1 text-[10.5px] text-amber-200/80">{PRESETS.find((p) => p.host === form.host)!.note}</p>}
          </div>
          <div className="grid sm:grid-cols-[1fr_110px] gap-3">
            <Field label="SMTP host" htmlFor="email-host" error={touched ? errors.host : undefined}>
              <input id="email-host" className={inputCls} value={form.host} onChange={(e) => set('host', e.target.value)} placeholder="smtp.example.com" autoComplete="off" />
            </Field>
            <Field label="Port" htmlFor="email-port" error={touched ? errors.port : undefined}>
              <input id="email-port" type="number" className={inputCls} value={form.port} onChange={(e) => set('port', Number(e.target.value))} />
            </Field>
          </div>
          <Field label="Security">
            <div className="inline-flex rounded-lg border border-white/[0.1] p-0.5" role="radiogroup" aria-label="Security">
              {(['STARTTLS', 'SSL', 'NONE'] as SmtpSecurity[]).map((s) => (
                <button key={s} type="button" role="radio" aria-checked={form.security === s}
                  onClick={() => setForm((f) => ({ ...f, security: s, port: f.port === PORT_FOR[f.security] ? PORT_FOR[s] : f.port }))}
                  className={clsx('px-3 py-1 rounded-md text-[11.5px]', form.security === s ? 'bg-indigo-600 text-white' : 'text-neutral-400 hover:text-white')}>
                  {s === 'NONE' ? 'None' : s === 'SSL' ? 'SSL/TLS' : 'STARTTLS'}
                </button>
              ))}
            </div>
          </Field>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Username" htmlFor="email-user" hint="Leave empty if the server needs no login.">
              <input id="email-user" className={inputCls} value={form.username ?? ''} onChange={(e) => set('username', e.target.value)} autoComplete="off" placeholder="alerts@example.com" />
            </Field>
            <Field label="Password" htmlFor="email-pass" error={touched ? errors.password : undefined} hint={view?.password_set ? `Stored (${view.password_masked}). Leave empty to keep it.` : 'Stored encrypted. For Gmail and Microsoft 365 use an app password.'}>
              <div className="relative">
                <input id="email-pass" type={showPass ? 'text' : 'password'} className={clsx(inputCls, 'pr-9')} value={form.password ?? ''} onChange={(e) => set('password', e.target.value)} autoComplete="new-password" placeholder={view?.password_set ? '••••••••' : ''} />
                <button type="button" onClick={() => setShowPass((s) => !s)} className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-500 hover:text-white" aria-label={showPass ? 'Hide password' : 'Show password'}>
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </Field>
            <Field label="From address" htmlFor="email-from" error={touched ? errors.from_email : undefined}>
              <input id="email-from" className={inputCls} value={form.from_email} onChange={(e) => set('from_email', e.target.value)} placeholder="sentrix-alerts@example.com" />
            </Field>
            <Field label="From name" htmlFor="email-from-name">
              <input id="email-from-name" className={inputCls} value={form.from_name} onChange={(e) => set('from_name', e.target.value)} />
            </Field>
          </div>
          <Field label="Recipients" htmlFor="email-recipients" error={touched ? errors.recipients : undefined} hint="Press Enter or comma after each address.">
            <RecipientsInput value={form.recipients} onChange={(v) => set('recipients', v)} error={touched ? errors.recipients : undefined} />
          </Field>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Send the test to" htmlFor="email-test-to" error={touched ? errors.test_recipient : undefined} hint="Optional. Empty sends it to every recipient.">
              <input id="email-test-to" className={inputCls} value={form.test_recipient ?? ''} onChange={(e) => set('test_recipient', e.target.value)} placeholder="you@example.com" />
            </Field>
            {!view?.configured && (
              <p className="self-end text-[10.5px] text-neutral-500 pb-2">Default rules: CRITICAL and HIGH at once, MEDIUM after 5 detections in an hour, LOW never. Change them after saving.</p>
            )}
          </div>
          <label className="flex items-center gap-2 text-[12px] text-neutral-300">
            <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} className="accent-indigo-500" /> Send alert emails once saved
          </label>
          <div className="flex items-center gap-2 pt-1">
            <button type="submit" disabled={saveTest.isPending} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-[12px] font-semibold text-white disabled:opacity-50">
              {saveTest.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} {saveTest.isPending ? 'Sending test email…' : 'Save & Test'}
            </button>
            {view?.configured && (
              <button type="button" onClick={() => { setEditing(false); setResult(null); setTouched(false); }} className="rounded-lg border border-white/[0.1] px-3 py-2 text-[12px] text-neutral-300 hover:text-white">Cancel</button>
            )}
            <span className="text-[10.5px] text-neutral-500">A test email is sent first; nothing is saved unless it is delivered.</span>
          </div>
        </form>
      )}

      {view?.configured && <NotificationRulesCard view={view} />}

      {view?.configured && (
        <section className="rounded-xl border border-white/[0.08] bg-[#12151E] p-4" aria-label="Recent alert emails">
          <h4 className="text-[12.5px] font-semibold text-white mb-2">Recent alert emails</h4>
          {deliveries.length === 0 ? (
            <p className="text-[11.5px] text-neutral-500">None yet. Alerts go out within about 20 seconds of a detection that matches the rules above.</p>
          ) : (
            <table className="w-full text-[11.5px]">
              <thead><tr className="text-left text-[10px] uppercase text-neutral-500"><th className="py-1">When</th><th>Type</th><th>Incident</th><th>Threat</th><th>Severity</th><th>Status</th><th>Recipients</th></tr></thead>
              <tbody>
                {deliveries.map((d) => (
                  <tr key={d.id} className="border-t border-white/[0.05]">
                    <td className="py-1.5 text-neutral-300">{new Date(d.created_at).toLocaleString()}</td>
                    <td className="text-neutral-300" title={d.rule ?? ''}>{d.kind === 'REPEAT_ALERT' ? `Repeated${d.detections ? ` (${d.detections})` : ''}` : 'Incident'}</td>
                    <td><a href={`/incidents/${d.incident_id}`} className="font-mono text-indigo-300">{d.incident_id}</a></td>
                    <td className="text-neutral-300 truncate max-w-[180px]">{d.threat_name ?? '—'}</td>
                    <td className="text-neutral-300">{d.severity}</td>
                    <td className={d.status === 'SENT' ? 'text-emerald-300' : 'text-red-300'} title={d.error ?? ''}>{d.status}{d.attempts > 1 ? ` (${d.attempts} tries)` : ''}</td>
                    <td className="text-neutral-400 truncate max-w-[220px]">{d.recipients.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      <EmailPreviewCard />
    </div>
  );
};
