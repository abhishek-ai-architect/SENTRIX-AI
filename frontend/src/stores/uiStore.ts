import { create } from 'zustand';

interface UiState {
  sidebarCollapsed: boolean;
  theme: 'dark' | 'light';
  toggleSidebar: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setTheme: (theme: 'dark' | 'light') => void;
}

const getStoredSidebarState = (): boolean => {
  if (typeof window === 'undefined') return false;
  return localStorage.getItem('sentrix_sidebar_collapsed') === 'true';
};

const getStoredTheme = (): 'dark' | 'light' => {
  if (typeof window === 'undefined') return 'dark';
  return (localStorage.getItem('sentrix_theme') as 'dark' | 'light') || 'dark';
};

export const useUiStore = create<UiState>((set) => ({
  sidebarCollapsed: getStoredSidebarState(),
  theme: getStoredTheme(),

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

  setTheme: (theme: 'dark' | 'light') => {
    localStorage.setItem('sentrix_theme', theme);
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    set({ theme });
  },
}));

