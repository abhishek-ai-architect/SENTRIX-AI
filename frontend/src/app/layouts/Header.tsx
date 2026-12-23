import React, { useState } from 'react';
import {
  Bell,
  ChevronDown,
  LogOut,
  Menu,
  Shield,
  User as UserIcon,
} from 'lucide-react';
import { Breadcrumbs } from '@/components/navigation/Breadcrumbs';
import { LiveIndicator } from '@/components/ui/LiveIndicator';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { useAuthStore } from '@/stores/authStore';
import { useLiveStreamStore } from '@/stores/liveStreamStore';
import { useUiStore } from '@/stores/uiStore';

export const Header: React.FC = () => {
  const { user, logout } = useAuthStore();
  const { toggleSidebar } = useUiStore();
  const { connectionState } = useLiveStreamStore();
  const [dropdownOpen, setDropdownOpen] = useState(false);

  return (
    <header className="sticky top-0 z-30 flex h-16 w-full items-center justify-between border-b border-white/[0.07] bg-sunken/90 px-6 backdrop-blur-md">
      {/* Left: Mobile Toggle & Breadcrumbs */}
      <div className="flex items-center gap-4">
        <button
          onClick={toggleSidebar}
          className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/[0.06] transition-colors"
          title="Toggle Navigation"
        >
          <Menu className="w-5 h-5" />
        </button>
        <Breadcrumbs />
      </div>

      {/* Right: Environment Pill, Live Telemetry, Notifications & User Menu */}
      <div className="flex items-center gap-5">
        {/* Environment Badge */}
        <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-indigo-500/30 bg-indigo-500/10 text-indigo-300 text-[11px] font-medium tracking-wide">
          <Shield className="w-3 h-3 text-indigo-400" />
          <span>Simulated SOC Mode</span>
        </div>

        {/* Live Stream Indicator */}
        <div className="hidden sm:block">
          <LiveIndicator state={connectionState} />
        </div>

        <ThemeToggle />

        {/* Notification Bell */}
        <button
          className="relative p-1.5 text-neutral-400 hover:text-white hover:bg-white/[0.06] rounded-lg transition-colors"
          title="Notifications"
        >
          <Bell className="w-4 h-4" />
          <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-indigo-500" />
        </button>

        {/* User Account Menu */}
        <div className="relative">
          <button
            onClick={() => setDropdownOpen(!dropdownOpen)}
            className="flex items-center gap-2.5 p-1 rounded-lg hover:bg-white/[0.06] transition-colors focus:outline-none"
          >
            <div className="w-7 h-7 rounded-full bg-gradient-to-tr from-indigo-600 to-indigo-400 flex items-center justify-center text-on-accent text-xs font-semibold shadow-inner">
              {user?.username?.charAt(0).toUpperCase() || 'A'}
            </div>
            <div className="hidden md:block text-left">
              <div className="text-xs font-medium text-neutral-200 leading-tight">
                {user?.username || 'Analyst'}
              </div>
              <div className="text-[10px] text-neutral-500 uppercase tracking-wider">
                {user?.role || 'SOC Staff'}
              </div>
            </div>
            <ChevronDown className="w-3.5 h-3.5 text-neutral-500" />
          </button>

          {/* User Dropdown */}
          {dropdownOpen && (
            <div
              className="absolute right-0 mt-2 w-52 rounded-xl bg-panel border border-white/[0.09] shadow-2xl py-1.5 z-50 text-xs"
              onClick={() => setDropdownOpen(false)}
            >
              <div className="px-3.5 py-2 border-b border-white/[0.06] mb-1">
                <div className="font-medium text-neutral-200">{user?.username}</div>
                <div className="text-[11px] text-neutral-400 truncate">{user?.email}</div>
              </div>

              <a
                href="/settings/profile"
                className="flex items-center gap-2 px-3.5 py-2 text-neutral-300 hover:bg-white/[0.06] hover:text-white transition-colors"
              >
                <UserIcon className="w-3.5 h-3.5 text-neutral-400" />
                <span>Account Profile</span>
              </a>

              <button
                onClick={() => logout()}
                className="w-full flex items-center gap-2 px-3.5 py-2 text-red-400 hover:bg-red-500/10 transition-colors text-left"
              >
                <LogOut className="w-3.5 h-3.5 text-red-400" />
                <span>Sign Out</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};

