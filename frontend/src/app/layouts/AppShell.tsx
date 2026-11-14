import React, { useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import { ToastContainer } from '@/components/feedback/ToastContainer';
import { useLiveStreamStore } from '@/stores/liveStreamStore';
import { useUiStore } from '@/stores/uiStore';
import { Header } from './Header';
import { Sidebar } from './Sidebar';

export const AppShell: React.FC = () => {
  const { sidebarCollapsed } = useUiStore();
  const { initializeStream } = useLiveStreamStore();

  useEffect(() => {
    // Start live WebSocket stream listener
    const cleanup = initializeStream();
    return cleanup;
  }, [initializeStream]);

  return (
    <div className="min-h-screen bg-[#090A0F] text-neutral-100 flex">
      {/* Sidebar Navigation */}
      <Sidebar />

      {/* Main Content Area */}
      <div
        className={`flex-1 flex flex-col min-h-screen transition-all duration-300 ease-in-out ${
          sidebarCollapsed ? 'ml-18' : 'ml-64'
        }`}
      >
        <Header />
        <main className="flex-1 p-6 md:p-8 max-w-7xl w-full mx-auto">
          <Outlet />
        </main>
      </div>

      {/* Global Toast Notifications */}
      <ToastContainer />
    </div>
  );
};

