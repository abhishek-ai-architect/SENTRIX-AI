import React from 'react';
import { ConnectionState } from '@/types';

interface LiveIndicatorProps {
  state: ConnectionState;
  showText?: boolean;
}

export const LiveIndicator: React.FC<LiveIndicatorProps> = ({ state, showText = true }) => {
  const config = {
    CONNECTED: {
      text: 'Live Telemetry',
      color: 'bg-emerald-500',
      glow: 'bg-emerald-500/20',
      textColor: 'text-emerald-400',
    },
    CONNECTING: {
      text: 'Connecting...',
      color: 'bg-amber-500',
      glow: 'bg-amber-500/20',
      textColor: 'text-amber-400',
    },
    RECONNECTING: {
      text: 'Reconnecting...',
      color: 'bg-orange-500',
      glow: 'bg-orange-500/20',
      textColor: 'text-orange-400',
    },
    DISCONNECTED: {
      text: 'Stream Offline',
      color: 'bg-red-500',
      glow: 'bg-red-500/20',
      textColor: 'text-red-400',
    },
  }[state];

  return (
    <div className="inline-flex items-center gap-2 select-none">
      <div className="relative flex items-center justify-center">
        {state === 'CONNECTED' && (
          <span className={`absolute w-3.5 h-3.5 rounded-full ${config.glow} animate-ping opacity-75`} />
        )}
        <span className={`relative w-2 h-2 rounded-full ${config.color}`} />
      </div>
      {showText && (
        <span className={`text-xs font-medium tracking-wide uppercase ${config.textColor}`}>
          {config.text}
        </span>
      )}
    </div>
  );
};

