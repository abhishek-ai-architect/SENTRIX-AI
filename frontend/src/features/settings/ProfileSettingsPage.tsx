import React, { useState } from 'react';
import { KeyRound, Lock, User as UserIcon } from 'lucide-react';
import { PremiumButton } from '@/components/ui/PremiumButton';
import {
  PremiumCard,
  PremiumCardBody,
  PremiumCardFooter,
  PremiumCardHeader,
} from '@/components/ui/PremiumCard';
import { api } from '@/services/api/apiClient';
import { useAuthStore } from '@/stores/authStore';
import { useNotificationStore } from '@/stores/notificationStore';

export const ProfileSettingsPage: React.FC = () => {
  const { user } = useAuthStore();
  const { addToast } = useNotificationStore();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isChanging, setIsChanging] = useState(false);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      addToast({
        type: 'error',
        title: 'Validation Error',
        message: 'New passwords do not match.',
      });
      return;
    }
    setIsChanging(true);
    try {
      await api.request('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      });
      addToast({
        type: 'success',
        title: 'Password Updated',
        message: 'Your account password has been updated and hashed with Argon2id.',
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Change Failed',
        message: err.message || 'Could not change password.',
      });
    } finally {
      setIsChanging(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      {/* Profile Overview */}
      <PremiumCard>
        <PremiumCardHeader>
          <div className="flex items-center gap-2">
            <UserIcon className="w-4 h-4 text-indigo-400" />
            <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">
              Analyst Account Profile
            </h3>
          </div>
        </PremiumCardHeader>
        <PremiumCardBody className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <span className="text-neutral-500 block text-[11px]">Username</span>
              <span className="font-semibold text-white">{user?.username}</span>
            </div>
            <div>
              <span className="text-neutral-500 block text-[11px]">Email</span>
              <span className="font-mono text-neutral-300">{user?.email}</span>
            </div>
            <div>
              <span className="text-neutral-500 block text-[11px]">Assigned Role</span>
              <span className="font-mono text-indigo-400 uppercase font-semibold">
                {user?.role}
              </span>
            </div>
            <div>
              <span className="text-neutral-500 block text-[11px]">Account Status</span>
              <span className="text-emerald-400 font-medium">Active & Verified</span>
            </div>
          </div>
        </PremiumCardBody>
      </PremiumCard>

      {/* Password Change Form */}
      <form onSubmit={handleChangePassword}>
        <PremiumCard>
          <PremiumCardHeader>
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-indigo-400" />
              <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">
                Update Password
              </h3>
            </div>
          </PremiumCardHeader>
          <PremiumCardBody className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-neutral-300 mb-1.5">
                Current Password
              </label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full bg-[#181D29] border border-white/[0.08] text-xs text-neutral-200 rounded-lg p-2.5 focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-300 mb-1.5">
                New Password (Minimum 10 characters)
              </label>
              <input
                type="password"
                required
                minLength={10}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full bg-[#181D29] border border-white/[0.08] text-xs text-neutral-200 rounded-lg p-2.5 focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-300 mb-1.5">
                Confirm New Password
              </label>
              <input
                type="password"
                required
                minLength={10}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full bg-[#181D29] border border-white/[0.08] text-xs text-neutral-200 rounded-lg p-2.5 focus:outline-none focus:border-indigo-500"
              />
            </div>
          </PremiumCardBody>
          <PremiumCardFooter>
            <span className="text-[11px] text-neutral-500">Hashed via Argon2id</span>
            <PremiumButton type="submit" size="sm" variant="primary" isLoading={isChanging}>
              Update Password
            </PremiumButton>
          </PremiumCardFooter>
        </PremiumCard>
      </form>
    </div>
  );
};

