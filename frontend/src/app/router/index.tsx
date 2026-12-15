import React, { Suspense, lazy } from 'react';
import { Navigate, createBrowserRouter } from 'react-router-dom';
import { AppShell } from '@/app/layouts/AppShell';
import { AuthLayout } from '@/app/layouts/AuthLayout';
import { ProtectedRoute } from '@/app/router/ProtectedRoute';
import { SkeletonLoader } from '@/components/ui/SkeletonLoader';

// Lazy-loaded route views
const LoginPage = lazy(() =>
  import('@/features/auth/LoginPage').then((m) => ({ default: m.LoginPage }))
);
const ForgotPasswordPage = lazy(() =>
  import('@/features/auth/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage }))
);
const DashboardPage = lazy(() =>
  import('@/features/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const SimulatorPage = lazy(() =>
  import('@/features/simulator/SimulatorPage').then((m) => ({ default: m.SimulatorPage }))
);
const LiveLogsPage = lazy(() =>
  import('@/features/weblogs/LiveLogsPage').then((m) => ({ default: m.LiveLogsPage }))
);
const EventsPage = lazy(() =>
  import('@/features/events/EventsPage').then((m) => ({ default: m.EventsPage }))
);
const EventDetailPage = lazy(() =>
  import('@/features/events/EventDetailPage').then((m) => ({ default: m.EventDetailPage }))
);
const IncidentsPage = lazy(() =>
  import('@/features/incidents/IncidentsPage').then((m) => ({ default: m.IncidentsPage }))
);
const IncidentDetailPage = lazy(() =>
  import('@/features/incidents/IncidentDetailPage').then((m) => ({ default: m.IncidentDetailPage }))
);
const InvestigationPage = lazy(() =>
  import('@/features/incidents/InvestigationPage').then((m) => ({ default: m.InvestigationPage }))
);
const AssistantPage = lazy(() =>
  import('@/features/assistant/AssistantPage').then((m) => ({ default: m.AssistantPage }))
);
const KnowledgePage = lazy(() =>
  import('@/features/knowledge/KnowledgePage').then((m) => ({ default: m.KnowledgePage }))
);
const KnowledgeGraphPage = lazy(() =>
  import('@/features/knowledge/graph/KnowledgeGraphPage').then((m) => ({ default: m.KnowledgeGraphPage }))
);
const LearnedDetectionsPage = lazy(() =>
  import('@/features/knowledge/detections/LearnedDetectionsPage').then((m) => ({ default: m.LearnedDetectionsPage }))
);
const AgentFloorPage = lazy(() =>
  import('@/features/agentfloor/AgentFloorPage').then((m) => ({ default: m.AgentFloorPage }))
);
const KnowledgeDetailPage = lazy(() =>
  import('@/features/knowledge/KnowledgeDetailPage').then((m) => ({ default: m.KnowledgeDetailPage }))
);
const ReportsPage = lazy(() =>
  import('@/features/reports/ReportsPage').then((m) => ({ default: m.ReportsPage }))
);
const ReportDetailPage = lazy(() =>
  import('@/features/reports/ReportDetailPage').then((m) => ({ default: m.ReportDetailPage }))
);
const SettingsLayout = lazy(() =>
  import('@/features/settings/SettingsLayout').then((m) => ({ default: m.SettingsLayout }))
);
const AiModelSettingsPage = lazy(() =>
  import('@/features/settings/AiModelSettingsPage').then((m) => ({ default: m.AiModelSettingsPage }))
);
const SecuritySettingsPage = lazy(() =>
  import('@/features/settings/SecuritySettingsPage').then((m) => ({ default: m.SecuritySettingsPage }))
);
const ProfileSettingsPage = lazy(() =>
  import('@/features/settings/ProfileSettingsPage').then((m) => ({ default: m.ProfileSettingsPage }))
);
const AppearanceSettingsPage = lazy(() =>
  import('@/features/settings/AppearanceSettingsPage').then((m) => ({ default: m.AppearanceSettingsPage }))
);
const EmailSettingsPage = lazy(() =>
  import('@/features/settings/EmailSettingsPage').then((m) => ({ default: m.EmailSettingsPage }))
);
const ForbiddenPage = lazy(() =>
  import('@/features/error/ForbiddenPage').then((m) => ({ default: m.ForbiddenPage }))
);
const NotFoundPage = lazy(() =>
  import('@/features/error/NotFoundPage').then((m) => ({ default: m.NotFoundPage }))
);

const SuspenseWrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <Suspense
    fallback={
      <div className="p-8 space-y-4">
        <SkeletonLoader className="h-8 w-48" />
        <SkeletonLoader className="h-48 w-full" />
      </div>
    }
  >
    {children}
  </Suspense>
);

export const router = createBrowserRouter([
  // Public Auth Routes
  {
    element: <AuthLayout />,
    children: [
      {
        path: '/login',
        element: (
          <SuspenseWrapper>
            <LoginPage />
          </SuspenseWrapper>
        ),
      },
      {
        path: '/forgot-password',
        element: (
          <SuspenseWrapper>
            <ForgotPasswordPage />
          </SuspenseWrapper>
        ),
      },
    ],
  },

  // Protected Authenticated App Routes
  {
    element: (
      <ProtectedRoute>
        <AppShell />
      </ProtectedRoute>
    ),
    children: [
      {
        path: '/',
        element: <Navigate to="/dashboard" replace />,
      },
      {
        path: '/dashboard',
        element: (
          <SuspenseWrapper>
            <DashboardPage />
          </SuspenseWrapper>
        ),
      },
      {
        path: '/simulator',
        element: (
          <SuspenseWrapper>
            <SimulatorPage />
          </SuspenseWrapper>
        ),
      },
      {
        path: '/logs',
        element: (
          <SuspenseWrapper>
            <LiveLogsPage />
          </SuspenseWrapper>
        ),
      },
      {
        path: '/events',
        element: (
          <SuspenseWrapper>
            <EventsPage />
          </SuspenseWrapper>
        ),
      },
      {
        path: '/events/:eventId',
        element: (
          <SuspenseWrapper>
            <EventDetailPage />
          </SuspenseWrapper>
        ),
      },
      {
        path: '/incidents',
        element: (
          <SuspenseWrapper>
            <IncidentsPage />
          </SuspenseWrapper>
        ),
      },
      {
        path: '/incidents/:incidentId',
        element: (
          <SuspenseWrapper>
            <IncidentDetailPage />
          </SuspenseWrapper>
        ),
      },
      {
        path: '/incidents/:incidentId/investigation',
        element: (
          <SuspenseWrapper>
            <InvestigationPage />
          </SuspenseWrapper>
        ),
      },
      {
        path: '/assistant',
        element: (
          <SuspenseWrapper>
            <AssistantPage />
          </SuspenseWrapper>
        ),
      },
      {
        path: '/assistant/:sessionId',
        element: (
          <SuspenseWrapper>
            <AssistantPage />
          </SuspenseWrapper>
        ),
      },
      {
        path: '/knowledge',
        element: (
          <SuspenseWrapper>
            <KnowledgePage />
          </SuspenseWrapper>
        ),
      },
      {
        path: '/knowledge/graph',
        element: (
          <SuspenseWrapper>
            <KnowledgeGraphPage />
          </SuspenseWrapper>
        ),
      },
      {
        path: '/knowledge/detections',
        element: (
          <SuspenseWrapper>
            <LearnedDetectionsPage />
          </SuspenseWrapper>
        ),
      },
      {
        path: '/knowledge/agents',
        element: (
          <SuspenseWrapper>
            <AgentFloorPage />
          </SuspenseWrapper>
        ),
      },
      {
        path: '/knowledge/:documentId',
        element: (
          <SuspenseWrapper>
            <KnowledgeDetailPage />
          </SuspenseWrapper>
        ),
      },
      // The Agent Workflows list was retired: the Agent Floor shows the team's work.
      { path: '/agents', element: <Navigate to="/knowledge/agents" replace /> },
      { path: '/agents/:runId', element: <Navigate to="/knowledge/agents" replace /> },
      {
        path: '/reports',
        element: (
          <SuspenseWrapper>
            <ReportsPage />
          </SuspenseWrapper>
        ),
      },
      {
        path: '/reports/:reportId',
        element: (
          <SuspenseWrapper>
            <ReportDetailPage />
          </SuspenseWrapper>
        ),
      },
      // Settings nested routes
      {
        path: '/settings',
        element: (
          <SuspenseWrapper>
            <SettingsLayout />
          </SuspenseWrapper>
        ),
        children: [
          {
            index: true,
            element: (
              <SuspenseWrapper>
                <AiModelSettingsPage />
              </SuspenseWrapper>
            ),
          },
          {
            path: 'ai-models',
            element: (
              <SuspenseWrapper>
                <AiModelSettingsPage />
              </SuspenseWrapper>
            ),
          },
          {
            path: 'security',
            element: (
              <SuspenseWrapper>
                <SecuritySettingsPage />
              </SuspenseWrapper>
            ),
          },
          {
            path: 'profile',
            element: (
              <SuspenseWrapper>
                <ProfileSettingsPage />
              </SuspenseWrapper>
            ),
          },
          {
            path: 'appearance',
            element: (
              <SuspenseWrapper>
                <AppearanceSettingsPage />
              </SuspenseWrapper>
            ),
          },
          {
            path: 'email',
            element: (
              <SuspenseWrapper>
                <EmailSettingsPage />
              </SuspenseWrapper>
            ),
          },
        ],
      },
      {
        path: '/403',
        element: (
          <SuspenseWrapper>
            <ForbiddenPage />
          </SuspenseWrapper>
        ),
      },
      {
        path: '*',
        element: (
          <SuspenseWrapper>
            <NotFoundPage />
          </SuspenseWrapper>
        ),
      },
    ],
  },
]);

