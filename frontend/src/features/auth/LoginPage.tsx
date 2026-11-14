import React, { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { ArrowRight, Lock, User as UserIcon } from 'lucide-react';
import { PremiumButton } from '@/components/ui/PremiumButton';
import { useAuthStore } from '@/stores/authStore';
import { useNotificationStore } from '@/stores/notificationStore';

const loginSchema = z.object({
  username_or_email: z.string().min(3, 'Username or email required'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  remember_me: z.boolean().default(false),
});

type LoginFormValues = z.infer<typeof loginSchema>;

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { login } = useAuthStore();
  const { addToast } = useNotificationStore();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const from = location.state?.from?.pathname || '/dashboard';

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      username_or_email: 'admin',
      password: '',
      remember_me: true,
    },
  });

  const onSubmit = async (values: LoginFormValues) => {
    setIsSubmitting(true);
    setLoginError(null);
    try {
      await login(values);
      addToast({
        type: 'success',
        title: 'Authentication Successful',
        message: 'Welcome to SENTRIX AI SOC Console.',
      });
      navigate(from, { replace: true });
    } catch (err: any) {
      setLoginError(err.message || 'Invalid username or password');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="bg-[#12151E] border border-white/[0.08] rounded-2xl p-7 shadow-2xl backdrop-blur-xl">
      <div className="mb-6">
        <h2 className="text-lg font-semibold text-white">SOC Analyst Sign In</h2>
        <p className="text-xs text-neutral-400 mt-1">
          Access the simulated autonomous threat telemetry console.
        </p>
      </div>

      {loginError && (
        <div className="mb-5 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
          {loginError}
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        {/* Username / Email */}
        <div>
          <label className="block text-xs font-medium text-neutral-300 mb-1.5">
            Username or Email
          </label>
          <div className="relative">
            <UserIcon className="absolute left-3 top-2.5 w-4 h-4 text-neutral-500" />
            <input
              type="text"
              {...register('username_or_email')}
              placeholder="e.g. admin or analyst@sentrix.local"
              className="w-full bg-[#181D29] border border-white/[0.08] rounded-lg pl-9 pr-3 py-2 text-sm text-neutral-200 placeholder-neutral-500 focus:outline-none focus:border-indigo-500/50 focus:ring-1 focus:ring-indigo-500/40 transition-colors"
            />
          </div>
          {errors.username_or_email && (
            <p className="text-[11px] text-red-400 mt-1">{errors.username_or_email.message}</p>
          )}
        </div>

        {/* Password */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-medium text-neutral-300">Password</label>
            <a
              href="/forgot-password"
              className="text-xs text-indigo-400 hover:text-indigo-300 transition-colors"
            >
              Forgot password?
            </a>
          </div>
          <div className="relative">
            <Lock className="absolute left-3 top-2.5 w-4 h-4 text-neutral-500" />
            <input
              type="password"
              {...register('password')}
              placeholder="••••••••••••"
              className="w-full bg-[#181D29] border border-white/[0.08] rounded-lg pl-9 pr-3 py-2 text-sm text-neutral-200 placeholder-neutral-500 focus:outline-none focus:border-indigo-500/50 focus:ring-1 focus:ring-indigo-500/40 transition-colors"
            />
          </div>
          {errors.password && (
            <p className="text-[11px] text-red-400 mt-1">{errors.password.message}</p>
          )}
        </div>

        {/* Remember Me */}
        <div className="flex items-center gap-2 pt-1">
          <input
            type="checkbox"
            id="remember_me"
            {...register('remember_me')}
            className="w-4 h-4 rounded bg-[#181D29] border border-white/[0.15] text-indigo-600 focus:ring-indigo-500/40"
          />
          <label htmlFor="remember_me" className="text-xs text-neutral-300 select-none cursor-pointer">
            Keep me logged in on this browser (Persistent Session)
          </label>
        </div>

        {/* Submit */}
        <div className="pt-2">
          <PremiumButton
            type="submit"
            className="w-full"
            isLoading={isSubmitting}
            rightIcon={<ArrowRight className="w-4 h-4" />}
          >
            Authenticate & Open Console
          </PremiumButton>
        </div>
      </form>

      {/* Development Hint */}
      <div className="mt-6 pt-4 border-t border-white/[0.05] text-[11px] text-neutral-500 text-center">
        Demo Credential: <code className="text-neutral-400">admin</code> / <code className="text-neutral-400">AdminSecurePassword2026!</code>
      </div>
    </div>
  );
};

