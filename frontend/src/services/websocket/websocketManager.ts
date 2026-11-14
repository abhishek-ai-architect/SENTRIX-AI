import { ConnectionState } from '@/types';

type MessageHandler = (data: any) => void;

class WebSocketManager {
  private static instance: WebSocketManager | null = null;
  private ws: WebSocket | null = null;
  private state: ConnectionState = 'DISCONNECTED';
  private reconnectAttempts = 0;
  private maxReconnectDelay = 30000;
  private baseReconnectDelay = 1000;
  private pingInterval: any = null;
  private reconnectTimer: any = null;
  private listeners: Map<string, Set<MessageHandler>> = new Map();
  private stateListeners: Set<(state: ConnectionState) => void> = new Set();
  private processedEventIds: Set<string> = new Set();
  private maxProcessedEventCache = 1000;

  private constructor() {}

  static getInstance(): WebSocketManager {
    if (!WebSocketManager.instance) {
      WebSocketManager.instance = new WebSocketManager();
    }
    return WebSocketManager.instance;
  }

  getState(): ConnectionState {
    return this.state;
  }

  private setState(newState: ConnectionState) {
    if (this.state !== newState) {
      this.state = newState;
      this.stateListeners.forEach((callback) => callback(newState));
    }
  }

  onStateChange(callback: (state: ConnectionState) => void): () => void {
    this.stateListeners.add(callback);
    callback(this.state);
    return () => {
      this.stateListeners.delete(callback);
    };
  }

  connect(token?: string) {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.setState(this.reconnectAttempts > 0 ? 'RECONNECTING' : 'CONNECTING');

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host;
    const tokenParam = token ? `?token=${encodeURIComponent(token)}` : '';
    const wsUrl = `${protocol}//${host}/api/v1/ws${tokenParam}`;

    try {
      this.ws = new WebSocket(wsUrl);

      this.ws.onopen = () => {
        this.setState('CONNECTED');
        this.reconnectAttempts = 0;
        this.startHeartbeat();
        // Notify subscribers of successful connection/reconnection
        this.emit('system:reconnected', { timestamp: new Date().toISOString() });
      };

      this.ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          const eventId = payload?.data?.id || payload?.data?.event_id;

          // Deduplication
          if (eventId) {
            if (this.processedEventIds.has(eventId)) {
              return;
            }
            this.processedEventIds.add(eventId);
            if (this.processedEventIds.size > this.maxProcessedEventCache) {
              const first = this.processedEventIds.values().next().value;
              if (first) this.processedEventIds.delete(first);
            }
          }

          // Route to general and channel-specific listeners
          this.emit(payload.type, payload.data || payload);
          if (payload.channel) {
            this.emit(`${payload.channel}:${payload.type}`, payload.data || payload);
          }
        } catch {
          // Non-JSON frames (e.g. raw heartbeat)
        }
      };

      this.ws.onerror = () => {
        // Handled in onclose
      };

      this.ws.onclose = (event) => {
        this.stopHeartbeat();
        this.ws = null;

        if (event.code === 4401 || event.code === 4403) {
          this.setState('DISCONNECTED');
          window.dispatchEvent(new CustomEvent('sentrix:auth_expired'));
          return;
        }

        this.setState('DISCONNECTED');
        this.scheduleReconnect(token);
      };
    } catch {
      this.scheduleReconnect(token);
    }
  }

  private scheduleReconnect(token?: string) {
    this.reconnectAttempts++;
    // Exponential backoff with jitter
    const backoff = Math.min(
      this.maxReconnectDelay,
      this.baseReconnectDelay * Math.pow(1.5, this.reconnectAttempts)
    );
    const jitter = Math.random() * 800;
    const delay = backoff + jitter;

    this.setState('RECONNECTING');
    this.reconnectTimer = setTimeout(() => {
      this.connect(token);
    }, delay);
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.pingInterval = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'PING', timestamp: Date.now() }));
      }
    }, 25000);
  }

  private stopHeartbeat() {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
  }

  subscribe(eventType: string, handler: MessageHandler): () => void {
    if (!this.listeners.has(eventType)) {
      this.listeners.set(eventType, new Set());
    }
    this.listeners.get(eventType)!.add(handler);

    return () => {
      const set = this.listeners.get(eventType);
      if (set) {
        set.delete(handler);
        if (set.size === 0) {
          this.listeners.delete(eventType);
        }
      }
    };
  }

  private emit(eventType: string, data: any) {
    const handlers = this.listeners.get(eventType);
    if (handlers) {
      handlers.forEach((handler) => handler(data));
    }
  }

  disconnect() {
    this.stopHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.setState('DISCONNECTED');
    this.reconnectAttempts = 0;
  }
}

export const wsManager = WebSocketManager.getInstance();

