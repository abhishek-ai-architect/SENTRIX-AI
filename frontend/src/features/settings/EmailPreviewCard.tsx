import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { Loader2, Monitor, Smartphone } from 'lucide-react';
import { api } from '@/services/api/apiClient';

type Kind = 'INCIDENT_ALERT' | 'REPEAT_ALERT' | 'TEST';
const KINDS: { id: Kind; label: string }[] = [
  { id: 'INCIDENT_ALERT', label: 'Incident alert' },
  { id: 'REPEAT_ALERT', label: 'Repeated activity' },
  { id: 'TEST', label: 'Test email' },
];
const SEVS = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
const DOT: Record<string, string> = { CRITICAL: 'bg-[#D92D20]', HIGH: 'bg-[#E04F16]', MEDIUM: 'bg-[#DC6803]', LOW: 'bg-[#1570EF]' };

/** The alert email exactly as recipients get it, built from the newest real report (or a sample). */
export const EmailPreviewCard: React.FC = () => {
  const [kind, setKind] = useState<Kind>('INCIDENT_ALERT');
  const [sev, setSev] = useState<(typeof SEVS)[number]>('CRITICAL');
  const [mobile, setMobile] = useState(false);
  const { data, isLoading, error } = useQuery({ queryKey: ['emailPreview', kind, sev], queryFn: () => api.getEmailPreview(kind, sev), staleTime: 30_000 });

  return (
    <section className="rounded-xl border border-white/[0.08] bg-panel p-4" aria-label="Email preview">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-[12.5px] font-semibold text-white mr-auto">Email preview</h4>
        <div className="inline-flex rounded-lg border border-white/[0.1] p-0.5" role="radiogroup" aria-label="Email type">
          {KINDS.map((k) => (
            <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} onClick={() => setKind(k.id)}
              className={clsx('px-2.5 py-1 rounded-md text-[11px]', kind === k.id ? 'bg-indigo-600 text-on-accent' : 'text-neutral-400 hover:text-white')}>{k.label}</button>
          ))}
        </div>
        {kind !== 'TEST' && (
          <div className="inline-flex rounded-lg border border-white/[0.1] p-0.5" role="radiogroup" aria-label="Preview severity">
            {SEVS.map((s) => (
              <button key={s} type="button" role="radio" aria-checked={sev === s} onClick={() => setSev(s)}
                className={clsx('px-2 py-1 rounded-md text-[10.5px] inline-flex items-center gap-1', sev === s ? 'bg-white/10 text-white' : 'text-neutral-400 hover:text-white')}>
                <span className={clsx('w-2 h-2 rounded-full', DOT[s])} />{s}
              </button>
            ))}
          </div>
        )}
        <div className="inline-flex rounded-lg border border-white/[0.1] p-0.5" role="radiogroup" aria-label="Screen size">
          <button type="button" role="radio" aria-checked={!mobile} aria-label="Desktop" onClick={() => setMobile(false)} className={clsx('p-1 rounded-md', !mobile ? 'bg-white/10 text-white' : 'text-neutral-400')}><Monitor className="w-3.5 h-3.5" /></button>
          <button type="button" role="radio" aria-checked={mobile} aria-label="Phone" onClick={() => setMobile(true)} className={clsx('p-1 rounded-md', mobile ? 'bg-white/10 text-white' : 'text-neutral-400')}><Smartphone className="w-3.5 h-3.5" /></button>
        </div>
      </div>
      {data && <p className="mt-2 text-[11.5px] text-neutral-400">Subject: <span className="text-neutral-100 font-medium">{data.subject}</span></p>}
      <div className="mt-2 rounded-lg bg-[#F2F4F7] overflow-hidden flex justify-center">
        {isLoading && <div className="h-[420px] flex items-center gap-2 text-[12px] text-neutral-600"><Loader2 className="w-4 h-4 animate-spin" /> Rendering…</div>}
        {error && <div role="alert" className="h-[120px] flex items-center text-[12px] text-red-700">{(error as Error).message}</div>}
        {data && (
          // sandbox="" : no scripts, no forms, no navigation of the app from inside the email
          <iframe title="Alert email preview" sandbox="" srcDoc={data.html} className="h-[620px] bg-on-accent transition-[width]" style={{ width: mobile ? 390 : '100%' }} />
        )}
      </div>
      <p className="mt-1.5 text-[10.5px] text-neutral-500">Built from the newest real {kind === 'TEST' ? '' : `${sev} `}attack report when there is one. Mail clients load the logo from its public URL.</p>
    </section>
  );
};
