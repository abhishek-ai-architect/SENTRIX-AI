import React from 'react';
import { Outlet } from 'react-router-dom';
import { Shield } from 'lucide-react';
import { ToastContainer } from '@/components/feedback/ToastContainer';

export const AuthLayout: React.FC = () => {
  return (
    <div className="min-h-screen bg-[#090A0F] text-neutral-100 flex flex-col justify-center items-center p-4 relative overflow-hidden">
      {/* Background radial gradient glow */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-indigo-600/10 rounded-full blur-[120px] pointer-events-none" />

      {/* Brand Header */}
      <div className="flex flex-col items-center mb-8 z-10 text-center">
        <div className="w-16 h-16 rounded-2xl overflow-hidden flex items-center justify-center shadow-2xl shadow-indigo-500/30 mb-3 border border-white/10 bg-black/40">
          <img src="/logo.png" alt="SENTRIX AI" className="w-full h-full object-cover" />
        </div>
        <h1 className="text-xl font-bold tracking-wider text-white">SENTRIX AI</h1>
        <p className="text-xs text-neutral-400 mt-1">Autonomous Security Operations Center</p>
      </div>

      {/* Form Card Container */}
      <div className="w-full max-w-md z-10">
        <Outlet />
      </div>

      {/* Footer Disclaimer */}
      <div className="mt-8 text-center text-xs text-neutral-500 z-10 max-w-sm">
        Protected by Argon2id cryptographic hashing, rotating session tokens, and strict audit logging.
      </div>

      <ToastContainer />
    </div>
  );
};

