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
  XCircle,
} from 'lucide-react';
import { api } from '@/services/api/apiClient';
import { useAuthStore } from '@/stores/authStore';
import { useNotificationStore } from '@/stores/notificationStore';
import type { EmailSettingsInput, EmailSettingsView, EmailTestResult } from '@/types';
import { NotificationRulesCard } from './NotificationRulesCard';
import { EmailPreviewCard } from './EmailPreviewCard';
import { AlertRecipientsCard, AlertRecipientsEditor, EMAIL_RE as RECIPIENT_RE, routingOf, type RecipientsValue } from './AlertRecipients';

const EMAIL_RE = /^[^@\s<>"']+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

const empty: EmailSettingsInput = {
  host: 'smtp.gmail.com', port: 587, use_tls: true, username: '', password: '', from_email: '', from_name: 'SENTRIX AI',
};

const fromView = (v: EmailSettingsView): EmailSettingsInput => ({
  host: v.host ?? '', port: v.port ?? 587, use_tls: v.use_tls ?? v.security !== 'NONE', username: v.username ?? '', password: '',
  from_email: v.from_email ?? '', from_name: v.from_name ?? 'SENTRIX AI',
});

/** A form field labelled with its plain name and the setting it maps to (e.g. EMAIL_SMTP_HOST). */
const Field: React.FC<{ label: string; setting: string; hint?: string; error?: string; children: React.ReactNode; htmlFor?: string }> = ({ label, setting, hint, error, children, htmlFor }) => (
  <div>
    <div className="flex items-baseline justify-between gap-2 mb-1">
      <label htmlFor={htmlFor} className="text-[11.5px] font-medium text-neutral-300">{label}</label>
      <span aria-hidden className="font-mono text-[9.5px] text-neutral-600">{setting}</span>
    </div>
    {children}
    {error ? <p className="mt-1 text-[10.5px] text-red-300">{error}</p> : hint ? <p className="mt-1 text-[10.5px] text-neutral-500">{hint}</p> : null}
  </div>
);
const inputCls = 'w-full rounded-lg bg-[#0E1118] border border-white/[0.1] px-3 py-2 text-[12.5px] text-neutral-100 placeholder-neutral-600 focus:outline-none focus:border-indigo-500/60';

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
  const [draftRecipients, setDraftRecipients] = useState<RecipientsValue>({ recipients: [], severities: {} });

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
  if (form.username && !form.password && !view?.password_set) errors.password = 'Required with a username';
  if (!view?.configured && draftRecipients.recipients.some((r) => !RECIPIENT_RE.test(r))) errors.recipients = 'Fix the highlighted addresses';
  const valid = Object.keys(errors).length === 0;

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['emailSettings'] });
    qc.invalidateQueries({ queryKey: ['emailDeliveries'] });
  };
  const saveTest = useMutation({
    mutationFn: () => api.saveAndTestEmailSettings({
      ...form, username: form.username || null, password: form.password || null,
      // the first save carries the recipients; afterwards the recipients card saves them on its own
      ...(view?.configured ? {} : { recipients: draftRecipients.recipients, recipient_severities: routingOf(draftRecipients) }),
    }),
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
          <p className="text-[12px] text-neutral-400 mt-0.5">SENTRIX emails a TLP:AMBER incident alert to the From address, sent in the background by a separate worker. Settings are saved only after a test email is delivered; the password is stored encrypted.</p>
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
              ['SMTP host', view.host],
              ['SMTP port', String(view.port)],
              ['Use TLS', (view.use_tls ?? view.security !== 'NONE') ? `Yes (${view.security === 'SSL' ? 'SSL/TLS' : 'STARTTLS'})` : 'No'],
              ['Username', view.username || 'none (no login)'],
              ['Password', view.password_set ? `${view.password_masked} (encrypted)` : 'none'],
              ['From email', view.from_email],
              ['From name', view.from_name],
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
          <div className="grid sm:grid-cols-[1fr_200px] gap-3">
            <Field label="SMTP host" setting="EMAIL_SMTP_HOST" htmlFor="email-host" error={touched ? errors.host : undefined}>
              <input id="email-host" className={inputCls} value={form.host} onChange={(e) => set('host', e.target.value)} placeholder="smtp.gmail.com" autoComplete="off" />
            </Field>
            <Field label="SMTP port" setting="EMAIL_SMTP_PORT" htmlFor="email-port" error={touched ? errors.port : undefined}>
              <input id="email-port" type="number" className={inputCls} value={form.port} onChange={(e) => set('port', Number(e.target.value))} />
            </Field>
          </div>
          <Field label="Use TLS" setting="EMAIL_SMTP_USE_TLS" hint={form.use_tls ? (form.port === 465 ? 'Implicit TLS (port 465).' : 'STARTTLS (port 587 for Gmail).') : 'Plain connection: only for a trusted internal relay.'}>
            <div className="inline-flex items-center gap-2.5 select-none">
              <button
                type="button"
                role="switch"
                aria-checked={form.use_tls}
                aria-label="Use TLS"
                onClick={() => set('use_tls', !form.use_tls)}
                className={clsx('relative w-9 h-5 rounded-full transition-colors', form.use_tls ? 'bg-indigo-600' : 'bg-white/[0.15]')}
              >
                <span className={clsx('absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform', form.use_tls && 'translate-x-4')} />
              </button>
              <span className="text-[12px] text-neutral-200">{form.use_tls ? 'true' : 'false'}</span>
            </div>
          </Field>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="SMTP username" setting="EMAIL_SMTP_USERNAME" htmlFor="email-user" hint="Leave empty if the server needs no login.">
              <input id="email-user" className={inputCls} value={form.username ?? ''} onChange={(e) => set('username', e.target.value)} autoComplete="off" placeholder="alerts@gmail.com" />
            </Field>
            <Field label="SMTP password" setting="EMAIL_SMTP_PASSWORD" htmlFor="email-pass" error={touched ? errors.password : undefined} hint={view?.password_set ? `Stored (${view.password_masked}). Leave empty to keep it.` : 'Stored encrypted. For Gmail use an app password.'}>
              <div className="relative">
                <input id="email-pass" type={showPass ? 'text' : 'password'} className={clsx(inputCls, 'pr-9')} value={form.password ?? ''} onChange={(e) => set('password', e.target.value)} autoComplete="new-password" placeholder={view?.password_set ? '••••••••' : ''} />
                <button type="button" onClick={() => setShowPass((s) => !s)} className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-500 hover:text-white" aria-label={showPass ? 'Hide password' : 'Show password'}>
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </Field>
            <Field label="From email" setting="SMTP_FROM_EMAIL" htmlFor="email-from" error={touched ? errors.from_email : undefined} hint={view?.configured ? 'Alerts go to the recipients below.' : 'Alerts go to the recipients below; with none, to this address.'}>
              <input id="email-from" className={inputCls} value={form.from_email} onChange={(e) => set('from_email', e.target.value)} placeholder="sentrix-alerts@gmail.com" />
            </Field>
            <Field label="From name" setting="EMAIL_SMTP_FROM_NAME" htmlFor="email-from-name">
              <input id="email-from-name" className={inputCls} value={form.from_name} onChange={(e) => set('from_name', e.target.value)} />
            </Field>
          </div>
          {!view?.configured && (
            <div>
              <div className="flex items-baseline justify-between gap-2 mb-1">
                <span className="text-[11.5px] font-medium text-neutral-300">Alert recipients</span>
                <span className="text-[10px] text-neutral-500">which priorities each address receives</span>
              </div>
              <AlertRecipientsEditor value={draftRecipients} onChange={setDraftRecipients} rules={undefined} fallback={form.from_email || 'the From email'} />
              {touched && errors.recipients && <p className="mt-1 text-[10.5px] text-red-300">{errors.recipients}</p>}
            </div>
          )}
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

      {view?.configured && <AlertRecipientsCard view={view} />}

      {view?.configured && <NotificationRulesCard view={view} />}

      {view?.configured && (
        <section className="rounded-xl border border-white/[0.08] bg-[#12151E] p-4" aria-label="Recent alert emails">
          <h4 className="text-[12.5px] font-semibold text-white mb-2">Recent alert emails</h4>
          {deliveries.length === 0 ? (
            <p className="text-[11.5px] text-neutral-500">None yet. Alerts go out within about 20 seconds of a detection that matches the rules above.</p>
          ) : (
            <table className="w-full text-[11.5px]">
              <thead><tr className="text-left text-[10px] uppercase text-neutral-500"><th className="py-1">When</th><th>Type</th><th>Incident</th><th>Threat</th><th>Severity</th><th>Status</th><th>Sent to</th></tr></thead>
              <tbody>
                {deliveries.map((d) => (
                  <tr key={d.id} className="border-t border-white/[0.05]">
                    <td className="py-1.5 text-neutral-300">{new Date(d.created_at).toLocaleString()}</td>
                    <td className="text-neutral-300" title={d.rule ?? ''}>{d.kind === 'REPEAT_ALERT' ? `Repeated${d.detections ? ` (${d.detections})` : ''}` : 'Incident'}</td>
                    <td><a href={`/incidents/${d.incident_id}`} className="font-mono text-indigo-300">{d.incident_id}</a></td>
                    <td className="text-neutral-300 truncate max-w-[180px]">{d.threat_name ?? '—'}</td>
                    <td className="text-neutral-300">{d.severity}</td>
                    <td className={d.status === 'SENT' ? 'text-emerald-300' : d.status === 'SKIPPED' ? 'text-amber-300' : 'text-red-300'} title={d.error ?? ''}>{d.status}{d.attempts > 1 ? ` (${d.attempts} tries)` : ''}</td>
                    <td className="text-neutral-400 truncate max-w-[220px]" title={d.recipients.join(', ')}>{d.recipients.length ? d.recipients.join(', ') : '—'}</td>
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
