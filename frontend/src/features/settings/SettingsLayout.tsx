import React from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { Bot, Key, Lock, Mail, Palette, Shield, User as UserIcon } from 'lucide-react';

export const SettingsLayout: React.FC = () => {
  const tabs = [
    { name: 'AI Models & RAG', path: '/settings', icon: Bot },
    { name: 'Security & Sessions', path: '/settings/security', icon: Lock },
    { name: 'User Profile', path: '/settings/profile', icon: UserIcon },
    { name: 'Appearance & UI', path: '/settings/appearance', icon: Palette },
    { name: 'Email Notifications', path: '/settings/email', icon: Mail },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <div className="flex items-center gap-2">
          <Shield className="w-5 h-5 text-indigo-400" />
          <h2 className="text-lg font-bold text-white">Platform Settings & Configuration</h2>
        </div>
        <p className="text-xs text-neutral-400 mt-0.5">
          Manage AI inference providers, session policies, email notifications, and visual preferences.
        </p>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-2 border-b border-white/[0.08] pb-1 overflow-x-auto">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <NavLink
              key={tab.path}
              to={tab.path}
              end={tab.path === '/settings'}
              className={({ isActive }) =>
                `flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-all ${
                  isActive
                    ? 'bg-indigo-600/20 text-indigo-400 border border-indigo-500/30'
                    : 'text-neutral-400 hover:text-neutral-200 hover:bg-white/[0.04]'
                }`
              }
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.name}</span>
            </NavLink>
          );
        })}
      </div>

      {/* Settings Sub-view */}
      <div>
        <Outlet />
      </div>
    </div>
  );
};

