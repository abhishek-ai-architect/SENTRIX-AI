import React from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  Activity,
  AlertOctagon,
  Bot,
  Building2,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  FileText,
  Flame,
  LayoutDashboard,
  Network,
  Radar,
  Library,
  Radio,
  Settings,
  Shield,
  Sliders,
  ScrollText,
} from 'lucide-react';
import { useUiStore } from '@/stores/uiStore';

interface NavItem {
  name: string;
  path: string;
  icon: React.ElementType;
  badge?: string;
}

interface NavGroup {
  group: string;
  items: NavItem[];
}

export const Sidebar: React.FC = () => {
  const { sidebarCollapsed, toggleSidebar } = useUiStore();
  const { pathname } = useLocation();

  const navGroups: NavGroup[] = [
    {
      group: 'Operations',
      items: [
        { name: 'SOC Overview', path: '/dashboard', icon: LayoutDashboard },
        { name: 'Attack Simulator', path: '/simulator', icon: Flame, badge: 'Studio' },
        { name: 'Live Log Console', path: '/logs', icon: ScrollText, badge: 'Live' },
        { name: 'Security Events', path: '/events', icon: Radio },
        { name: 'Incidents', path: '/incidents', icon: AlertOctagon },
      ],
    },
    {
      group: 'AI & Intelligence',
      items: [
        { name: 'SOC Assistant', path: '/assistant', icon: Bot },
        { name: 'Knowledge Base', path: '/knowledge', icon: Library },
        { name: 'Knowledge Graph', path: '/knowledge/graph', icon: Network },
        { name: 'Learned Detections', path: '/knowledge/detections', icon: Radar },
        { name: 'Agent Floor', path: '/knowledge/agents', icon: Building2, badge: '3D' },
      ],
    },
    {
      group: 'Governance',
      items: [
        { name: 'Reports & Audits', path: '/reports', icon: FileText },
        { name: 'Platform Settings', path: '/settings', icon: Settings },
      ],
    },
  ];

  // A nav item stays inactive when a more specific sibling owns the current
  // route (for example /knowledge vs /knowledge/graph).
  const allPaths = navGroups.flatMap((g) => g.items.map((i) => i.path));
  const shadowedBySibling = (path: string, current: string) =>
    allPaths.some(
      (other) =>
        other !== path &&
        other.startsWith(`${path}/`) &&
        (current === other || current.startsWith(`${other}/`)),
    );

  return (
    <aside
      className={`fixed top-0 left-0 z-40 h-screen transition-all duration-300 ease-in-out border-r border-white/[0.07] bg-[#0A0C12] flex flex-col justify-between ${
        sidebarCollapsed ? 'w-18' : 'w-64'
      }`}
    >
      {/* Top Branding */}
      <div>
        <div className="flex h-16 items-center justify-between px-4 border-b border-white/[0.06]">
          <div className="flex items-center gap-3 overflow-hidden">
            <div className="w-9 h-9 rounded-xl overflow-hidden flex items-center justify-center shadow-lg shadow-indigo-600/20 shrink-0 border border-white/10 bg-black/40">
              <img src="/logo.png" alt="SENTRIX AI" className="w-full h-full object-cover" />
            </div>
            {!sidebarCollapsed && (
              <div className="flex flex-col">
                <span className="font-bold text-sm tracking-wider text-white">SENTRIX AI</span>
                <span className="text-[10px] text-neutral-400 font-mono tracking-tight uppercase">
                  Autonomous SOC
                </span>
              </div>
            )}
          </div>

          <button
            onClick={toggleSidebar}
            className="p-1.5 rounded-md text-neutral-400 hover:text-white hover:bg-white/[0.06] transition-colors"
            title={sidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
          >
            {sidebarCollapsed ? (
              <ChevronRight className="w-4 h-4" />
            ) : (
              <ChevronLeft className="w-4 h-4" />
            )}
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="p-3 space-y-6 overflow-y-auto">
          {navGroups.map((group) => (
            <div key={group.group}>
              {!sidebarCollapsed && (
                <div className="px-3 mb-2 text-[10px] font-semibold tracking-wider text-neutral-500 uppercase">
                  {group.group}
                </div>
              )}
              <div className="space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.path}
                      to={item.path}
                      className={({ isActive }) =>
                        `flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium transition-all ${
                          isActive && !shadowedBySibling(item.path, pathname)
                            ? 'bg-indigo-600/20 text-indigo-400 border border-indigo-500/30'
                            : 'text-neutral-400 hover:text-white hover:bg-white/[0.04]'
                        } ${sidebarCollapsed ? 'justify-center px-0' : ''}`
                      }
                      title={sidebarCollapsed ? item.name : undefined}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      {!sidebarCollapsed && (
                        <div className="flex items-center justify-between w-full">
                          <span>{item.name}</span>
                          {item.badge && (
                            <span className="px-1.5 py-0.5 text-[9px] font-semibold bg-indigo-500/20 text-indigo-300 rounded border border-indigo-500/30">
                              {item.badge}
                            </span>
                          )}
                        </div>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </div>

      {/* Bottom Status Card */}
      {!sidebarCollapsed && (
        <div className="p-3.5 m-3 rounded-xl bg-[#12151E] border border-white/[0.06] text-xs">
          <div className="flex items-center justify-between text-neutral-400 mb-1">
            <span className="text-[11px] font-medium">Engine Mode</span>
            <span className="text-[10px] font-mono text-emerald-400">ACTIVE</span>
          </div>
          <div className="text-[11px] text-neutral-500 truncate">LangGraph Multi-Agent RAG</div>
        </div>
      )}
    </aside>
  );
};

