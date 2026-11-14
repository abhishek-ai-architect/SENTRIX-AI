import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Mail } from 'lucide-react';
import { PremiumButton } from '@/components/ui/PremiumButton';

export const ForgotPasswordPage: React.FC = () => {
  const [submitted, setSubmitted] = useState(false);
  const [email, setEmail] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (email) {
      setSubmitted(true);
    }
  };

  return (
    <div className="bg-[#12151E] border border-white/[0.08] rounded-2xl p-7 shadow-2xl backdrop-blur-xl">
      <div className="mb-6">
        <h2 className="text-lg font-semibold text-white">Password Recovery</h2>
        <p className="text-xs text-neutral-400 mt-1">
          Request an authorized security credential reset link.
        </p>
      </div>

      {submitted ? (
        <div className="text-center py-4">
          <div className="w-12 h-12 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 mx-auto mb-3">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <h3 className="text-sm font-semibold text-white">Recovery Instructions Dispatched</h3>
          <p className="text-xs text-neutral-400 mt-1.5 mb-6 max-w-xs mx-auto">
            If an active analyst account matches <strong className="text-neutral-200">{email}</strong>, recovery instructions have been sent.
          </p>
          <Link to="/login">
            <PremiumButton variant="secondary" className="w-full">
              Return to Login
            </PremiumButton>
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-neutral-300 mb-1.5">
              Work Email Address
            </label>
            <div className="relative">
              <Mail className="absolute left-3 top-2.5 w-4 h-4 text-neutral-500" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="analyst@sentrix.local"
                className="w-full bg-[#181D29] border border-white/[0.08] rounded-lg pl-9 pr-3 py-2 text-sm text-neutral-200 placeholder-neutral-500 focus:outline-none focus:border-indigo-500/50 focus:ring-1 focus:ring-indigo-500/40"
              />
            </div>
          </div>

          <div className="pt-2">
            <PremiumButton type="submit" className="w-full">
              Send Reset Link
            </PremiumButton>
          </div>

          <div className="text-center pt-2">
            <Link
              to="/login"
              className="inline-flex items-center gap-1.5 text-xs text-neutral-400 hover:text-white transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Login</span>
            </Link>
          </div>
        </form>
      )}
    </div>
  );
};

