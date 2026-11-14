import React from 'react';
import { KeyRound, Lock, Radio, Shield, ShieldCheck } from 'lucide-react';
import {
  PremiumCard,
  PremiumCardBody,
  PremiumCardHeader,
} from '@/components/ui/PremiumCard';

export const SecuritySettingsPage: React.FC = () => {
  return (
    <div className="space-y-6 max-w-3xl">
      <PremiumCard>
        <PremiumCardHeader>
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-indigo-400" />
            <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">
              Cryptographic & Session Architecture Policies
            </h3>
          </div>
        </PremiumCardHeader>
        <PremiumCardBody className="space-y-4 text-xs">
          <div className="flex items-center justify-between p-3.5 rounded-xl bg-black/30 border border-white/[0.06]">
            <div>
              <div className="font-semibold text-white">Password Hash Algorithm</div>
              <div className="text-[11px] text-neutral-400 mt-0.5">
                Argon2id (Memory: 64MiB, Iterations: 3, Parallelism: 4)
              </div>
            </div>
            <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/30">
              ACTIVE
            </span>
          </div>

          <div className="flex items-center justify-between p-3.5 rounded-xl bg-black/30 border border-white/[0.06]">
            <div>
              <div className="font-semibold text-white">Access Token Lifetime</div>
              <div className="text-[11px] text-neutral-400 mt-0.5">
                Signed HMAC-SHA256 JWT expiring every 15 minutes
              </div>
            </div>
            <span className="text-[10px] font-mono text-indigo-400 bg-indigo-500/10 px-2 py-0.5 rounded border border-indigo-500/30">
              15m TTL
            </span>
          </div>

          <div className="flex items-center justify-between p-3.5 rounded-xl bg-black/30 border border-white/[0.06]">
            <div>
              <div className="font-semibold text-white">Refresh Token Rotation & Storage</div>
              <div className="text-[11px] text-neutral-400 mt-0.5">
                Stored in HttpOnly SameSite=Lax cookie with database SHA-256 hash tracking and reuse detection
              </div>
            </div>
            <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/30">
              ROTATING COOKIE
            </span>
          </div>

          <div className="flex items-center justify-between p-3.5 rounded-xl bg-black/30 border border-white/[0.06]">
            <div>
              <div className="font-semibold text-white">WebSocket Authentication Gate</div>
              <div className="text-[11px] text-neutral-400 mt-0.5">
                Validated cookie session handshake, heartbeat ping/pong (25s interval), client deduplication
              </div>
            </div>
            <span className="text-[10px] font-mono text-cyan-400 bg-cyan-500/10 px-2 py-0.5 rounded border border-cyan-500/30">
              ENFORCED
            </span>
          </div>
        </PremiumCardBody>
      </PremiumCard>
    </div>
  );
};

