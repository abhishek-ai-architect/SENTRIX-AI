import React from 'react';
import { clsx } from 'clsx';
import { Check, Palette } from 'lucide-react';
import { PremiumCard, PremiumCardBody, PremiumCardHeader } from '@/components/ui/PremiumCard';
import { THEME_OPTIONS, useThemeChoice } from '@/components/ui/ThemeToggle';

/** Small preview of each theme (fixed colours: it shows the theme, whatever is active). */
const PREVIEW: Record<string, { bg: string; panel: string; line: string }> = {
  light: { bg: '#F4F5F8', panel: '#FFFFFF', line: '#D5D9E0' },
  dark: { bg: '#090A0F', panel: '#12151E', line: '#2A3040' },
};

export const AppearanceSettingsPage: React.FC = () => {
  const { theme, resolvedTheme, choose } = useThemeChoice();

  return (
    <div className="space-y-6 max-w-3xl">
      <PremiumCard>
        <PremiumCardHeader>
          <div className="flex items-center gap-2">
            <Palette className="w-4 h-4 text-indigo-400" />
            <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">Theme</h3>
          </div>
        </PremiumCardHeader>
        <PremiumCardBody className="space-y-4">
          <p className="text-[12px] text-neutral-400">
            Saved on your account, so it follows you to any browser. <strong className="text-neutral-200">System</strong> matches your
            device and switches automatically (now: {resolvedTheme}).
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3" role="radiogroup" aria-label="Theme">
            {THEME_OPTIONS.map((o) => {
              const on = theme === o.value;
              const sides = o.value === 'system' ? ['light', 'dark'] : [o.value];
              return (
                <button
                  key={o.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => void choose(o.value)}
                  className={clsx(
                    'p-3 rounded-xl border text-left transition-all',
                    on ? 'border-indigo-500 ring-2 ring-indigo-500/20 bg-indigo-500/5' : 'border-white/[0.08] hover:border-white/[0.18]',
                  )}
                >
                  <div className="flex h-16 rounded-lg overflow-hidden border border-white/[0.08] mb-3" aria-hidden>
                    {sides.map((s) => (
                      <div key={s} className="flex-1 p-2 space-y-1.5" style={{ background: PREVIEW[s].bg }}>
                        <div className="h-2 w-2/3 rounded" style={{ background: PREVIEW[s].line }} />
                        <div className="h-7 rounded" style={{ background: PREVIEW[s].panel, border: `1px solid ${PREVIEW[s].line}` }} />
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <o.icon className="w-4 h-4 text-neutral-400" aria-hidden />
                    <span className="text-xs font-semibold text-white flex-1">{o.label}</span>
                    {on && <Check className="w-4 h-4 text-indigo-400" aria-hidden />}
                  </div>
                  <div className="text-[11px] text-neutral-400 mt-1">{o.hint}</div>
                </button>
              );
            })}
          </div>
        </PremiumCardBody>
      </PremiumCard>
    </div>
  );
};
