import React, { useEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { Check, Monitor, Moon, Sun } from 'lucide-react';
import { useNotificationStore } from '@/stores/notificationStore';
import { useUiStore, type ThemePreference } from '@/stores/uiStore';

export const THEME_OPTIONS: { value: ThemePreference; label: string; hint: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', hint: 'Light backgrounds', icon: Sun },
  { value: 'dark', label: 'Dark', hint: 'Graphite backgrounds', icon: Moon },
  { value: 'system', label: 'System', hint: 'Follow your device', icon: Monitor },
];

/** Hook used by the toggle and the Appearance page: changes the theme and saves it on the account. */
export function useThemeChoice() {
  const { theme, resolvedTheme, setTheme } = useUiStore();
  const { addToast } = useNotificationStore();
  const choose = (value: ThemePreference) =>
    setTheme(value).catch((err: Error) =>
      addToast({ type: 'error', title: 'Theme not saved to your account', message: err.message || 'It applies in this browser only.' }),
    );
  return { theme, resolvedTheme, choose };
}

/** Header button: shows the current theme; opens Light / Dark / System. */
export const ThemeToggle: React.FC = () => {
  const { theme, resolvedTheme, choose } = useThemeChoice();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', close);
    };
  }, [open]);
  const Icon = resolvedTheme === 'dark' ? Moon : Sun;
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Theme: ${THEME_OPTIONS.find((o) => o.value === theme)?.label ?? 'System'}`}
        title="Theme"
        className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/[0.06] transition-colors"
      >
        <Icon className="w-4 h-4" aria-hidden />
      </button>
      {open && (
        <div role="menu" aria-label="Theme" className="absolute right-0 mt-2 w-44 rounded-xl bg-panel border border-white/[0.09] shadow-2xl p-1 z-50">
          {THEME_OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              role="menuitemradio"
              aria-checked={theme === o.value}
              onClick={() => {
                setOpen(false);
                void choose(o.value);
              }}
              className={clsx(
                'w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors',
                theme === o.value ? 'bg-indigo-500/10 text-indigo-300' : 'text-neutral-300 hover:bg-white/[0.06] hover:text-white',
              )}
            >
              <o.icon className="w-4 h-4 shrink-0" aria-hidden />
              <span className="flex-1">{o.label}</span>
              {theme === o.value && <Check className="w-3.5 h-3.5" aria-hidden />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
