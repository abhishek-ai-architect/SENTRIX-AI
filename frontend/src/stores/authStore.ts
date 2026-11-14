import { create } from 'zustand';
import { api } from '@/services/api/apiClient';
import { wsManager } from '@/services/websocket/websocketManager';
import { User } from '@/types';

interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  initializeAuth: () => Promise<void>;
  login: (credentials: { username_or_email: string; password: string; remember_me: boolean }) => Promise<void>;
  logout: () => Promise<void>;
  setUser: (user: User | null) => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  isAuthenticated: false,
  isLoading: true,

  initializeAuth: async () => {
    set({ isLoading: true });
    try {
      // First attempt to restore session via silent refresh / me
      const user = await api.getCurrentUser();
      set({ user, isAuthenticated: true, isLoading: false });
      wsManager.connect();
    } catch {
      // If getCurrentUser failed with 401, check if refresh succeeds
      try {
        const refreshData = await api.refreshSession();
        if (refreshData?.access_token) {
          const user = await api.getCurrentUser();
          set({ user, isAuthenticated: true, isLoading: false });
          wsManager.connect(refreshData.access_token);
          return;
        }
      } catch {
        // No active session
      }
      set({ user: null, isAuthenticated: false, isLoading: false });
      wsManager.disconnect();
    }
  },

  login: async (credentials) => {
    set({ isLoading: true });
    try {
      const data = await api.login(credentials);
      set({ user: data.user, isAuthenticated: true, isLoading: false });
      wsManager.connect(data.tokens.access_token);
    } catch (error) {
      set({ isLoading: false });
      throw error;
    }
  },

  logout: async () => {
    try {
      await api.logout();
    } finally {
      wsManager.disconnect();
      set({ user: null, isAuthenticated: false, isLoading: false });
    }
  },

  setUser: (user) => {
    set({ user, isAuthenticated: !!user });
  },
}));

// Listen for global auth expiration events from API/WebSocket
if (typeof window !== 'undefined') {
  window.addEventListener('sentrix:auth_expired', () => {
    useAuthStore.getState().logout();
  });
}

