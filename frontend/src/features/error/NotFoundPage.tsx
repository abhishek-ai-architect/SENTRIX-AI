import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Compass, FileQuestion } from 'lucide-react';
import { PremiumButton } from '@/components/ui/PremiumButton';

export const NotFoundPage: React.FC = () => {
  return (
    <div className="min-h-[70vh] flex flex-col items-center justify-center text-center p-6">
      <div className="w-14 h-14 rounded-2xl bg-indigo-500/10 border border-indigo-500/30 flex items-center justify-center text-indigo-400 mb-4 shadow-xl shadow-indigo-950/40">
        <Compass className="w-7 h-7" />
      </div>
      <div className="font-mono text-xs uppercase tracking-widest text-indigo-400 mb-1">
        HTTP 404 Route Not Found
      </div>
      <h1 className="text-xl font-bold text-white mb-2">Endpoint Does Not Exist</h1>
      <p className="text-xs text-neutral-400 max-w-sm mb-6 leading-relaxed">
        The requested URL path was not recognized by the SENTRIX AI router metadata registry.
      </p>
      <Link to="/dashboard">
        <PremiumButton variant="secondary" leftIcon={<ArrowLeft className="w-4 h-4" />}>
          Return to Dashboard
        </PremiumButton>
      </Link>
    </div>
  );
};

