import { create } from 'zustand';
import { api } from '@/services/api/apiClient';
import { useAuthStore } from '@/stores/authStore';

/** The user's choice: follow the operating system, or a fixed theme. */
export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

const THEME_KEY = 'sentrix_theme';

interface UiState {
  sidebarCollapsed: boolean;
  /** What the user picked (saved on their account; cached in localStorage for the first paint). */
  theme: ThemePreference;
  /** What is on screen now. */
  resolvedTheme: ResolvedTheme;
  toggleSidebar: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  /** Apply a theme; `save` (default) also stores it on the signed-in user's account. */
  setTheme: (theme: ThemePreference, opts?: { save?: boolean }) => Promise<void>;
}

const getStoredSidebarState = (): boolean => {
  if (typeof window === 'undefined') return false;
  return localStorage.getItem('sentrix_sidebar_collapsed') === 'true';
};

export function isThemePreference(v: unknown): v is ThemePreference {
  return v === 'system' || v === 'light' || v === 'dark';
}

const getStoredTheme = (): ThemePreference => {
  if (typeof window === 'undefined') return 'system';
  const v = localStorage.getItem(THEME_KEY);
  return isThemePreference(v) ? v : 'system';
};

const systemDark = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : true;

export function resolveTheme(pref: ThemePreference, prefersDark = systemDark()): ResolvedTheme {
  return pref === 'system' ? (prefersDark ? 'dark' : 'light') : pref;
}

/** Put the theme class on <html> (index.html does the same before the first paint). */
function applyTheme(theme: ResolvedTheme, animate: boolean) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (root.classList.contains(theme) && !root.classList.contains(theme === 'dark' ? 'light' : 'dark')) return;
  if (animate) {
    root.classList.add('theme-transition');
    window.setTimeout(() => root.classList.remove('theme-transition'), 250);
  }
  root.classList.toggle('dark', theme === 'dark');
  root.classList.toggle('light', theme === 'light');
  root.style.colorScheme = theme;
}

export const useUiStore = create<UiState>((set, get) => ({
  sidebarCollapsed: getStoredSidebarState(),
  theme: getStoredTheme(),
  resolvedTheme: resolveTheme(getStoredTheme()),

  toggleSidebar: () => {
    set((state) => {
      const next = !state.sidebarCollapsed;
      localStorage.setItem('sentrix_sidebar_collapsed', String(next));
      return { sidebarCollapsed: next };
    });
  },

  setSidebarCollapsed: (collapsed: boolean) => {
    localStorage.setItem('sentrix_sidebar_collapsed', String(collapsed));
    set({ sidebarCollapsed: collapsed });
  },

  setTheme: async (theme, opts) => {
    const previous = get().theme;
    const resolved = resolveTheme(theme);
    localStorage.setItem(THEME_KEY, theme);
    applyTheme(resolved, true);
    set({ theme, resolvedTheme: resolved });
    const user = useAuthStore.getState().user;
    if (opts?.save === false || !user || user.theme === theme) return;
    try {
      const updated = await api.updatePreferences({ theme });
      useAuthStore.getState().setUser(updated);
    } catch (err) {
      // not saved on the account: keep it on screen, but say so
      if (get().theme === theme && previous !== theme) console.warn('Theme not saved to your account', err);
      throw err;
    }
  },
}));

if (typeof window !== 'undefined') {
  applyTheme(useUiStore.getState().resolvedTheme, false);
  // "System" follows the operating system live
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', (e) => {
    const { theme } = useUiStore.getState();
    if (theme !== 'system') return;
    const resolved = resolveTheme('system', e.matches);
    applyTheme(resolved, true);
    useUiStore.setState({ resolvedTheme: resolved });
  });
  // The account's saved theme wins once the user is known (sign-in, page load, another browser)
  useAuthStore.subscribe((s, prev) => {
    const saved = s.user?.theme;
    if (s.user && s.user !== prev.user && isThemePreference(saved) && saved !== useUiStore.getState().theme) {
      void useUiStore.getState().setTheme(saved, { save: false });
    }
  });
}
