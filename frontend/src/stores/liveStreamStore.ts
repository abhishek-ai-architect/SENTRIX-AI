import { create } from 'zustand';
import { wsManager } from '@/services/websocket/websocketManager';
import { ConnectionState, SecurityEvent } from '@/types';

interface LiveStreamState {
  connectionState: ConnectionState;
  recentEvents: SecurityEvent[];
  activeAlertCount: number;
  addEvent: (event: SecurityEvent) => void;
  setConnectionState: (state: ConnectionState) => void;
  initializeStream: () => () => void;
}

export const useLiveStreamStore = create<LiveStreamState>((set, get) => ({
  connectionState: 'DISCONNECTED',
  recentEvents: [],
  activeAlertCount: 0,

  addEvent: (event) => {
    set((state) => {
      const updated = [event, ...state.recentEvents.slice(0, 49)];
      const alertInc = event.severity === 'CRITICAL' || event.severity === 'HIGH' ? 1 : 0;
      return {
        recentEvents: updated,
        activeAlertCount: state.activeAlertCount + alertInc,
      };
    });
  },

  setConnectionState: (connectionState) => set({ connectionState }),

  initializeStream: () => {
    // Sync connection state
    const unsubscribeState = wsManager.onStateChange((state) => {
      set({ connectionState: state });
    });

    // Listen to live ingested security events
    const unsubscribeEvents = wsManager.subscribe('SECURITY_EVENT_INGESTED', (eventData) => {
      get().addEvent(eventData);
    });

    return () => {
      unsubscribeState();
      unsubscribeEvents();
    };
  },
}));

