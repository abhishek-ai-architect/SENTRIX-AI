import React from 'react';
import { Check, Moon, Palette, Sun } from 'lucide-react';
import {
  PremiumCard,
  PremiumCardBody,
  PremiumCardHeader,
} from '@/components/ui/PremiumCard';
import { useUiStore } from '@/stores/uiStore';

export const AppearanceSettingsPage: React.FC = () => {
  const { theme, setTheme } = useUiStore();

  return (
    <div className="space-y-6 max-w-3xl">
      <PremiumCard>
        <PremiumCardHeader>
          <div className="flex items-center gap-2">
            <Palette className="w-4 h-4 text-indigo-400" />
            <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">
              Color Theme & Visual Ergonomics
            </h3>
          </div>
        </PremiumCardHeader>
        <PremiumCardBody className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            {/* Dark Graphite Option */}
            <button
              type="button"
              onClick={() => setTheme('dark')}
              className={`p-4 rounded-xl border text-left transition-all cursor-pointer ${
                theme === 'dark'
                  ? 'border-indigo-500 bg-[#161B28] shadow-lg shadow-indigo-950/40'
                  : 'border-white/[0.08] bg-[#0E1017] hover:border-white/[0.15]'
              }`}
            >
              <div className="flex items-center justify-between mb-3">
                <div className="w-8 h-8 rounded-lg bg-indigo-500/10 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
                  <Moon className="w-4 h-4" />
                </div>
                {theme === 'dark' && <Check className="w-4 h-4 text-indigo-400" />}
              </div>
              <div className="text-xs font-bold text-white">Dark Graphite (Default)</div>
              <div className="text-[11px] text-neutral-400 mt-1">
                Refined macOS-inspired dark palette for high-contrast SOC operations.
              </div>
            </button>

            {/* Polished Light Option */}
            <button
              type="button"
              onClick={() => setTheme('light')}
              className={`p-4 rounded-xl border text-left transition-all cursor-pointer ${
                theme === 'light'
                  ? 'border-indigo-500 bg-[#161B28] shadow-lg shadow-indigo-950/40'
                  : 'border-white/[0.08] bg-[#0E1017] hover:border-white/[0.15]'
              }`}
            >
              <div className="flex items-center justify-between mb-3">
                <div className="w-8 h-8 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
                  <Sun className="w-4 h-4" />
                </div>
                {theme === 'light' && <Check className="w-4 h-4 text-indigo-400" />}
              </div>
              <div className="text-xs font-bold text-white">Polished Light</div>
              <div className="text-[11px] text-neutral-400 mt-1">
                Clean daylight palette with crisp neutral borders and typography.
              </div>
            </button>
          </div>
        </PremiumCardBody>
      </PremiumCard>
    </div>
  );
};

