import React from 'react';
import { AGENTS, type AgentId } from '../agents';

/** Small vector portrait matching each 3D character (colour, hair, accessory). */
export const AgentAvatar: React.FC<{ id: AgentId; size?: number; mood?: 'happy' | 'neutral' | 'focused' }> = ({ id, size = 40, mood = 'neutral' }) => {
  const a = AGENTS[id];
  const mouth = mood === 'happy' ? 'M16 27 Q20 31 24 27' : mood === 'focused' ? 'M17 27.5 L23 27.5' : 'M17 27 Q20 29 23 27';
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden className="shrink-0">
      <defs>
        <radialGradient id={`av-${id}`} cx="35%" cy="30%" r="75%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.55" />
          <stop offset="35%" stopColor={a.color} />
          <stop offset="100%" stopColor={a.color} stopOpacity="0.85" />
        </radialGradient>
      </defs>
      <ellipse cx="20" cy="21" rx="15.5" ry="15" fill={`url(#av-${id})`} />
      {id === 'analyst' && <path d="M5.5 18 Q8 4 20 5 Q32 5 34.5 17 Q27 9 14 13 Q9 14 5.5 18Z" fill="#3b2a22" />}
      {id === 'detection' && (
        <>
          <path d="M6 16 Q9 5 20 5.5 Q31 5 34 16 Q26 10 20 10 Q13 10 6 16Z" fill="#1f2a24" />
          <path d="M4 20 Q4 3 20 3 Q36 3 36 20" fill="none" stroke="#1d2327" strokeWidth="2.4" />
          <rect x="1.5" y="17" width="5" height="8" rx="2.4" fill="#1d2327" />
          <rect x="33.5" y="17" width="5" height="8" rx="2.4" fill="#1d2327" />
        </>
      )}
      {id === 'engineer' && (
        <>
          <path d="M5 17 Q6 3 20 3 Q34 3 35 17Z" fill="#2a3550" />
          <rect x="4.5" y="14" width="31" height="5" rx="2.5" fill="#d7dcf2" />
        </>
      )}
      {id === 'judge' && <path d="M6 17 Q8 5 20 5 Q31 5 34 15 Q24 6 16 11 Q10 12 6 17Z" fill="#5b3a1e" />}
      <ellipse cx="14.5" cy="21.5" rx="2.6" ry="3.4" fill="#fff" />
      <ellipse cx="25.5" cy="21.5" rx="2.6" ry="3.4" fill="#fff" />
      <circle cx="14.8" cy="22" r="1.7" fill="#16161f" />
      <circle cx="25.8" cy="22" r="1.7" fill="#16161f" />
      {id === 'analyst' && (
        <g fill="none" stroke="#2a1d17" strokeWidth="1.1">
          <circle cx="14.5" cy="21.5" r="4.3" />
          <circle cx="25.5" cy="21.5" r="4.3" />
          <path d="M18.8 21.5 L21.2 21.5" />
        </g>
      )}
      <path d={mouth} fill="none" stroke="#4a171d" strokeWidth="1.4" strokeLinecap="round" />
      <ellipse cx="10" cy="26" rx="2.2" ry="1.3" fill="#ffa0aa" opacity="0.6" />
      <ellipse cx="30" cy="26" rx="2.2" ry="1.3" fill="#ffa0aa" opacity="0.6" />
    </svg>
  );
};
