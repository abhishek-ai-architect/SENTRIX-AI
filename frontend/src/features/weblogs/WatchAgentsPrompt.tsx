import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, ScrollText } from 'lucide-react';
import { PremiumModal } from '@/components/ui/PremiumModal';

const SEEN = 'sentrix.logs.watchPrompt';

/** Asked once per session on /logs: stay with the raw logs, or watch the AI team work them in 3D. */
export const WatchAgentsPrompt: React.FC = () => {
  const navigate = useNavigate();
  const [open, setOpen] = useState(() => {
    try {
      return !sessionStorage.getItem(SEEN) && !localStorage.getItem(SEEN);
    } catch {
      return false;
    }
  });
  const [never, setNever] = useState(false);
  const close = (go: boolean) => {
    try {
      sessionStorage.setItem(SEEN, '1');
      if (never) localStorage.setItem(SEEN, '1');
    } catch {
      /* storage blocked: just close */
    }
    setOpen(false);
    if (go) navigate('/knowledge/agents');
  };
  return (
    <PremiumModal isOpen={open} onClose={() => close(false)} title="How do you want to watch?" description="The same live traffic, two ways." maxWidth="lg">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => close(false)}
          className="text-left rounded-xl border border-white/[0.08] bg-[#12151E] p-3 hover:border-white/20"
        >
          <ScrollText className="w-5 h-5 text-indigo-300 mb-2" aria-hidden />
          <div className="text-[13px] font-semibold text-white">See live logs here</div>
          <p className="mt-1 text-[11.5px] text-neutral-400 leading-snug">The raw request stream, traffic controls and detection coverage.</p>
        </button>
        <button
          type="button"
          onClick={() => close(true)}
          className="text-left rounded-xl border border-[#ff4d4f]/30 bg-[#ff4d4f]/[0.07] p-3 hover:border-[#ff4d4f]/60"
        >
          <Building2 className="w-5 h-5 text-[#ff8a85] mb-2" aria-hidden />
          <div className="text-[13px] font-semibold text-white">Watch the agents work (3D)</div>
          <p className="mt-1 text-[11.5px] text-neutral-400 leading-snug">The AI team monitors this feed in the office, the red team simulates attacks, and alerts flash when a learned threat is caught.</p>
        </button>
      </div>
      <label className="mt-3 flex items-center gap-2 text-[11px] text-neutral-400">
        <input type="checkbox" checked={never} onChange={(e) => setNever(e.target.checked)} className="accent-indigo-500" />
        Don&apos;t ask again
      </label>
    </PremiumModal>
  );
};
