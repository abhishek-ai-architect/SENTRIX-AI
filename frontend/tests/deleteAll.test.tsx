import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { api } from '../src/services/api/apiClient';
import { useAuthStore } from '../src/stores/authStore';
import { useNotificationStore } from '../src/stores/notificationStore';
import { EventsPage } from '../src/features/events/EventsPage';
import { IncidentsPage } from '../src/features/incidents/IncidentsPage';
import { AgentsPage } from '../src/features/agents/AgentsPage';

const empty = { items: [], total: 3, page: 1, page_size: 20, total_pages: 1 };

function renderPage(page: React.ReactElement, role: string) {
  useAuthStore.setState({ user: { id: 'u1', username: role, role } as never });
  vi.spyOn(api, 'getEvents').mockResolvedValue(empty as never);
  vi.spyOn(api, 'getIncidents').mockResolvedValue(empty as never);
  vi.spyOn(api, 'getAgentRuns').mockResolvedValue(empty as never);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{page}</MemoryRouter>
    </QueryClientProvider>
  );
}

async function confirmWipe() {
  fireEvent.click(await screen.findByRole('button', { name: 'Delete all' }));
  const confirm = screen.getByRole('button', { name: 'Delete everything' });
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Type DELETE ALL to confirm'), { target: { value: 'delete all' } });
  expect(confirm).toBeDisabled(); // exact phrase only
  fireEvent.change(screen.getByLabelText('Type DELETE ALL to confirm'), { target: { value: 'DELETE ALL' } });
  fireEvent.click(confirm);
}

afterEach(() => {
  vi.restoreAllMocks();
  useNotificationStore.setState({ notifications: [] } as never);
});

describe('Delete all', () => {
  it('wipes security events after the typed confirmation and reports the counts', async () => {
    const wipe = vi.spyOn(api, 'deleteAllEvents').mockResolvedValue({ events: 120, incident_links: 40 });
    const toast = vi.spyOn(useNotificationStore.getState(), 'addToast');
    renderPage(<EventsPage />, 'admin');
    await confirmWipe();
    await waitFor(() => expect(wipe).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete everything' })).not.toBeInTheDocument());
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ message: '120 events and 40 incident links removed.' }));
  });

  it('wipes incidents and agent runs from their pages', async () => {
    const incidents = vi.spyOn(api, 'deleteAllIncidents').mockResolvedValue({ incidents: 5, incident_links: 9, agent_runs: 12 });
    renderPage(<IncidentsPage />, 'admin');
    await confirmWipe();
    await waitFor(() => expect(incidents).toHaveBeenCalledTimes(1));
  });

  it('wipes agent runs', async () => {
    const runs = vi.spyOn(api, 'deleteAllAgentRuns').mockResolvedValue({ agent_runs: 7 });
    renderPage(<AgentsPage />, 'admin');
    await confirmWipe();
    await waitFor(() => expect(runs).toHaveBeenCalledTimes(1));
  });

  it('shows the server error and keeps the dialog open', async () => {
    vi.spyOn(api, 'deleteAllEvents').mockRejectedValue(new Error('Only an administrator can delete all records'));
    renderPage(<EventsPage />, 'admin');
    await confirmWipe();
    expect(await screen.findByRole('alert')).toHaveTextContent('Only an administrator');
  });

  it('is hidden from analysts and viewers', async () => {
    renderPage(<EventsPage />, 'analyst');
    await screen.findByText('Security Event Telemetry');
    expect(screen.queryByRole('button', { name: 'Delete all' })).not.toBeInTheDocument();
  });
});
