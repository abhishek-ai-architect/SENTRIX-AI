import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { DashboardPage, agoLabel } from '@/features/dashboard/DashboardPage';
import { api } from '@/services/api/apiClient';
import type { DashboardMetrics } from '@/types';

// ECharts needs a real canvas; record the option it would draw instead
const drawn: unknown[] = [];
vi.mock('echarts-for-react', () => ({
  default: ({ option }: { option: unknown }) => {
    drawn.push(option);
    return <div data-testid="echart" />;
  },
}));

const metrics = (over: Partial<DashboardMetrics> = {}): DashboardMetrics => ({
  total_events: 798, active_incidents: 13, critical_incidents: 11, high_severity_incidents: 1, resolved_incidents: 0,
  attack_category_distribution: { INITIAL_ACCESS: 13 }, severity_distribution: { CRITICAL: 11, HIGH: 1 }, status_distribution: {},
  recent_activity_timeline: [],
  event_timeline: Array.from({ length: 24 }, (_, i) => ({ timestamp: new Date(Date.UTC(2026, 11, 23, i)).toISOString(), count: i === 23 ? 20 : 0 })),
  ...over,
} as DashboardMetrics);

const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('dashboard', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    drawn.length = 0;
  });

  it('says how long ago the data was updated', () => {
    expect(agoLabel(0, 1000)).toBe('not loaded yet');
    expect(agoLabel(10_000, 10_500)).toBe('just now');
    expect(agoLabel(10_000, 22_000)).toBe('12 s ago');
    expect(agoLabel(0 + 1, 3 * 60_000 + 1)).toBe('3 min ago');
  });

  it('draws the real hourly event counts and refreshes on demand', async () => {
    const get = vi.spyOn(api, 'getDashboardMetrics').mockResolvedValue(metrics());
    renderPage();
    expect(await screen.findByText('798')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/Live.*Updated (just now|\d+ s ago)/);
    // the timeline is the API's 24 hourly points, not placeholder numbers
    await waitFor(() => {
      const line = [...drawn].reverse().find((o) => (o as { series?: { name?: string }[] }).series?.[0]?.name === 'Security Events') as { series: { data: number[] }[] };
      expect(line.series[0].data).toHaveLength(24);
      expect(line.series[0].data[23]).toBe(20);
    });
    const calls = get.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh now' }));
    await waitFor(() => expect(get.mock.calls.length).toBe(calls + 1));
  });

  it('auto-refresh can be paused, and the choice is remembered', async () => {
    vi.spyOn(api, 'getDashboardMetrics').mockResolvedValue(metrics());
    renderPage();
    const toggle = await screen.findByRole('button', { name: /Auto-refresh 5 s/ });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Auto-refresh off' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('status')).toHaveTextContent('Paused');
    expect(localStorage.getItem('sentrix_dashboard_auto_refresh')).toBe('off');
  });
});
