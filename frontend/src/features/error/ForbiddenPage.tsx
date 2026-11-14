import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Lock, ShieldAlert } from 'lucide-react';
import { PremiumButton } from '@/components/ui/PremiumButton';

export const ForbiddenPage: React.FC = () => {
  return (
    <div className="min-h-[70vh] flex flex-col items-center justify-center text-center p-6">
      <div className="w-14 h-14 rounded-2xl bg-red-500/10 border border-red-500/30 flex items-center justify-center text-red-400 mb-4 shadow-xl shadow-red-950/40">
        <ShieldAlert className="w-7 h-7" />
      </div>
      <div className="font-mono text-xs uppercase tracking-widest text-red-400 mb-1">
        HTTP 403 Forbidden
      </div>
      <h1 className="text-xl font-bold text-white mb-2">Access Denied</h1>
      <p className="text-xs text-neutral-400 max-w-sm mb-6 leading-relaxed">
        Your active role does not possess authorization to inspect or execute actions within this restricted SOC partition.
      </p>
      <Link to="/dashboard">
        <PremiumButton variant="secondary" leftIcon={<ArrowLeft className="w-4 h-4" />}>
          Return to Dashboard
        </PremiumButton>
      </Link>
    </div>
  );
};

