import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { recentIncidents, recentlyLearned } from './standupFacts';
import { useSearchParams } from 'react-router-dom';
import { clsx } from 'clsx';
import { Building2, ChevronRight, Hand, HelpCircle, Maximize2, Minimize2, Pause, Play, Radio, RotateCcw, SkipForward, Video, VideoOff } from 'lucide-react';
import { api } from '@/services/api/apiClient';
import { useAuthStore } from '@/stores/authStore';
import { useNotificationStore } from '@/stores/notificationStore';
import { useUiStore } from '@/stores/uiStore';
import type { ThreatPipelineRun } from '@/types';
import { StopTrainingButton } from '@/features/knowledge/components/StopTrainingButton';
import type { AgentId } from './agents';
import type { CameraPreset, FloorSnapshot, OfficeWorld, Story } from './engine/world';
import type { SocLog } from './soc';
import { boardThreats, buildStoryboard } from './storyboard';
import { ApprovalReviewModal } from './ui/ApprovalReviewModal';
import { LiveLogTail } from './ui/LiveLogTail';
import { useSocFeed } from './ui/useSocFeed';
import { useDispatchFeed } from './ui/useDispatchFeed';
import { BeatTimeline } from './ui/BeatTimeline';
import { DetectedPanel } from './ui/DetectedPanel';
import { FloorViewport } from './ui/FloorViewport';
import { NowCard, nowState } from './ui/NowCard';
import { PipelineStepper } from './ui/PipelineStepper';
import { SimulateBar } from './ui/SimulateBar';

const TRIGGER: Record<ThreatPipelineRun['trigger'], string> = { TRAINING: 'Training', REBUILD: 'Rebuild', REWRITE: 'AI rewrite', EDIT: 'Manual edit' };

interface EventBurstRecord {
  id: string;
  timestamp: string;
  event_type: string;
  source_ip: string;
  signature: string;
  detections: { threat_key: string | null; name: string; confidence: number | null }[];
}

function runLabel(r: ThreatPipelineRun): string {
  return `${TRIGGER[r.trigger]} · ${r.document_title ?? r.threat_key ?? r.id.slice(0, 8)}`;
}

const FOLLOW_KEY = 'sentrix_floor_follow_attacks';

const CAMERAS: { key: CameraPreset; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'board', label: 'Threat board' },
  { key: 'redteam', label: 'Red team' },
  { key: 'outbox', label: 'Email outbox' },
];

/** The office backdrop per theme. */
const BACKDROP = { dark: '#10141f', light: '#E6E9EF' } as const;

/** Agent Floor: the four AI agents of the threat pipeline, at work in a 3D office. */
export const AgentFloorPage: React.FC = () => {
  const [params] = useSearchParams();
  const runParam = params.get('run');
  const docParam = params.get('doc');
  const { data: runs = [] } = useQuery({
    queryKey: ['pipelineRuns', { limit: 20, floor: true }],
    queryFn: () => api.getPipelineRuns({ limit: 20 }),
    refetchInterval: (q) => ((q.state.data ?? []).some((r) => r.status === 'RUNNING') ? 2000 : 8000),
  });

  const run = useMemo(() => {
    if (runParam) return runs.find((r) => r.id === runParam) ?? null;
    // opened from the upload dialog: follow that document's training run as soon as it starts
    if (docParam) return runs.find((r) => r.document_id === docParam) ?? null;
    return runs.find((r) => r.status === 'RUNNING') ?? runs[0] ?? null;
  }, [runs, runParam, docParam]);
  const waitingForDoc = !!docParam && !runParam && !run;

  const { data: threats } = useQuery({
    queryKey: ['threats', { floor: true }],
    queryFn: () => api.getThreats(),
    refetchInterval: run?.status === 'RUNNING' || run?.status === 'AWAITING_APPROVAL' ? 3000 : 15000,
  });
  const catalog = useMemo(() => boardThreats(threats), [threats]);
  const { data: docs } = useQuery({
    queryKey: ['knowledgeDocs', { floor: true }],
    queryFn: () => api.getKnowledgeDocs(),
    refetchInterval: run?.status === 'RUNNING' ? 3000 : 15000,
  });
  // the stand-up recaps the latest incidents and what was learned (same queries as the Detected panel)
  const { data: incidentPage } = useQuery({
    queryKey: ['incidents', { floor: true }],
    queryFn: () => api.getIncidents({ page: 1, page_size: 8 }),
    refetchInterval: 5000,
  });
  const { data: activity } = useQuery({
    queryKey: ['notificationActivity', { minutes: 60 }],
    queryFn: () => api.getNotificationActivity(60),
    refetchInterval: 6000,
    retry: false,
  });
  const role = useAuthStore((s) => s.user?.role);
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;

  const beats = useMemo(() => buildStoryboard(run), [run]);
  const names = useMemo(() => {
    const out: Record<string, string> = {};
    for (const b of beats) Object.assign(out, b.data.names ?? {});
    return out;
  }, [beats]);
  const story: Story = useMemo(
    () => ({
      runId: run?.id ?? null,
      title: run ? runLabel(run) : 'No training yet',
      beats,
      running: run?.status === 'RUNNING',
      names,
    }),
    // a new object only when the content changes, so polling does not restart the scene
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [run?.id, run?.status, run?.updated_at, beats.length, beats.map((b) => `${b.kind}${b.live}`).join()],
  );

  const world = useRef<OfficeWorld | null>(null);
  const [snap, setSnap] = useState<FloorSnapshot | null>(null);
  const [selected, setSelected] = useState<AgentId | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [camera, setCamera] = useState<CameraPreset>('overview');
  // the camera follows each simulated attack through the office (remembered in this browser)
  const [follow, setFollow] = useState(() => localStorage.getItem(FOLLOW_KEY) !== 'off');
  const followRef = useRef(follow);
  const toggleFollow = useCallback(() => {
    setFollow((on) => {
      const next = !on;
      followRef.current = next;
      localStorage.setItem(FOLLOW_KEY, next ? 'on' : 'off');
      world.current?.setFollowAttacks(next);
      return next;
    });
  }, []);

  // the library shelves carry the knowledge documents; the stand-up briefs on what was learned
  const library = useMemo(() => (docs ?? []).map((d) => ({ title: d.title, status: d.status })), [docs]);
  const facts = useMemo(
    () => ({
      threats: catalog.length,
      ready: catalog.filter((t) => t.status === 'ready').length,
      approval: catalog.filter((t) => t.status === 'approval').length,
      learning: catalog.filter((t) => t.status === 'learning').length,
      detections: (threats ?? []).reduce((n, t) => n + (t.detectable_patterns || 0), 0),
      documents: (docs ?? []).filter((d) => d.status === 'INDEXED').length,
      incidents: recentIncidents(incidentPage?.items, activity),
      learned: recentlyLearned(threats, Object.fromEntries((docs ?? []).map((d) => [d.id, d.title]))),
    }),
    [catalog, threats, docs, incidentPage, activity],
  );
  const threatNames = useMemo(() => Object.fromEntries((threats ?? []).map((t) => [t.key, t.name])), [threats]);
  const extrasRef = useRef({ library, facts });
  extrasRef.current = { library, facts };

  const onLogs = useCallback((logs: SocLog[]) => world.current?.pushLogs(logs), []);
  const feed = useSocFeed(onLogs, threatNames);
  // attack reports being emailed (or filed): the Threat Analyst acts them out at the outbox
  useDispatchFeed(useCallback((d) => world.current?.dispatch(d), []));

  const onReady = useCallback((w: OfficeWorld | null) => {
    world.current = w;
    w?.setFollowAttacks(followRef.current);
    w?.setCatalog(catalogRef.current);
    w?.setLibrary(extrasRef.current.library);
    w?.setSocFacts(extrasRef.current.facts);
  }, []);
  useEffect(() => {
    world.current?.setCatalog(catalog);
  }, [catalog]);
  useEffect(() => {
    world.current?.setLibrary(library);
  }, [library]);
  useEffect(() => {
    world.current?.setSocFacts(facts);
  }, [facts]);
  useEffect(() => {
    world.current?.setSocStreaming(feed.streaming);
  }, [feed.streaming, snap === null]); // eslint-disable-line react-hooks/exhaustive-deps

  // the approval gate and the red team, on this page
  const { addToast } = useNotificationStore();
  const [reviewKey, setReviewKey] = useState<string | null>(null);
  const reviewId = useMemo(() => (threats ?? []).find((t) => t.key === reviewKey)?.id ?? null, [threats, reviewKey]);
  const pendingApproval = useMemo(() => catalog.filter((t) => t.status === 'approval').map((t) => ({ key: t.key, name: t.name })), [catalog]);
  const simulate = useMutation({
    mutationFn: async ({ key, name, surface }: { key: string; name: string; surface?: 'WEB' | 'EVENT' }) => {
      if (surface !== 'EVENT') return api.burstWebLogs(key, 20);
      // Event-surface threats: the event simulator ingests them (learned detections and incidents run
      // server-side); the records are replayed into the floor's feed so the team reacts to them.
      const res = (await api.triggerSimulatorBurst(key, 20)) as { records?: EventBurstRecord[] };
      const logs: SocLog[] = (res.records ?? []).map((r) => ({
        id: r.id, time: r.timestamp, method: 'EVT', path: `${r.event_type} ${r.signature}`, status: 0, ip: r.source_ip,
        attack: { key, name },
        detected: r.detections.map((d) => ({ key: d.threat_key ?? key, name: threatNames[d.threat_key ?? key] ?? d.name, confidence: d.confidence ?? 0.5 })),
      }));
      for (let i = 0; i < logs.length; i += 4) window.setTimeout(() => feed.inject(logs.slice(i, i + 4)), (i / 4) * 600);
      return res;
    },
    onMutate: ({ key, name }) => {
      world.current?.simulate(key, name);
      world.current?.setSocStreaming(true);
      if (!followRef.current) {
        // not following: just look at the red team
        world.current?.camera3('redteam');
        setCamera('redteam');
      }
    },
    onError: (err: Error, { name }) => addToast({ type: 'error', title: `Could not simulate ${name}`, message: err.message }),
  });
  const launch = useCallback((key: string, name: string, surface?: 'WEB' | 'EVENT') => {
    // from the narration or the review dialog: run the surface that has an approved emulation
    const emus = (threats ?? []).find((t) => t.key === key)?.emulations;
    const pick = surface ?? (emus?.WEB?.approved != null || emus?.EVENT?.approved == null ? 'WEB' : 'EVENT');
    simulate.mutate({ key, name, surface: pick });
  }, [simulate, threats]);

  const flyTo = useCallback((key: CameraPreset) => {
    setCamera(key);
    setSelected(null);
    world.current?.select(null, false);
    world.current?.camera3(key);
  }, []);


  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setFullscreen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const mode = snap?.mode ?? (story.running ? 'live' : 'rest');
  const cursor = snap ? (mode === 'rest' ? beats.length - 1 : snap.cursor) : beats.length - 1;
  const beat = beats[Math.max(0, Math.min(cursor, beats.length - 1))] ?? null;
  const ready = catalog.filter((t) => t.status === 'ready').length;
  const now = nowState({ soc: snap?.soc ?? null, beat: beats.length ? beat : null, mode, running: story.running, waitingForDoc, pending: pendingApproval, ready });
  const stoppable = run?.status === 'RUNNING' && run.trigger === 'TRAINING' && !!run.document_id && (role === 'admin' || role === 'analyst');

  // the office backdrop follows the light / dark theme
  const resolvedTheme = useUiStore((st) => st.resolvedTheme);
  useEffect(() => {
    world.current?.setBackground(BACKDROP[resolvedTheme]);
  }, [resolvedTheme, snap === null]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={clsx('flex flex-col gap-5', fullscreen ? 'fixed inset-0 z-50 p-5 bg-canvas overflow-y-auto' : 'min-h-[calc(100vh-7.5rem)]')}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <Building2 className="w-5 h-5 text-indigo-400" aria-hidden />
            <h2 className="text-lg font-bold text-white">Agent Floor</h2>
            {mode !== 'rest' && (
              <span className={clsx('px-2 py-0.5 rounded-full text-[11px] font-semibold', mode === 'live' ? 'text-red-300 bg-red-500/10' : 'text-sky-300 bg-sky-500/10')}>
                {mode === 'live' ? '● Live' : 'Replay'}
              </span>
            )}
          </div>
          <p className="text-[13px] text-neutral-400 mt-1">Your AI security team learns threats from documents, then catches them in live traffic.</p>
        </div>
        <div className="flex items-center gap-2">
          {stoppable && run?.document_id && <StopTrainingButton documentId={run.document_id} title={run.document_title ?? 'this document'} size="md" />}
          <button
            type="button"
            onClick={() => setFullscreen((f) => !f)}
            className="p-2 rounded-lg text-neutral-400 hover:text-white bg-panel border border-white/[0.07]"
            aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}
          >
            {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <PipelineStepper run={run} />

      <div className="grid gap-5 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="relative rounded-2xl overflow-hidden border border-white/[0.07] bg-sunken h-[540px]">
          <FloorViewport story={story} onSnapshot={setSnap} onSelect={setSelected} onReady={onReady} />
          <div className="absolute left-3 top-3 flex items-center gap-1 rounded-xl bg-black/55 backdrop-blur px-1.5 py-1" role="toolbar" aria-label="Camera">
            {CAMERAS.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => flyTo(c.key)}
                aria-pressed={camera === c.key && !selected}
                className={clsx('px-2.5 py-1 rounded-lg text-[12px]', camera === c.key && !selected ? 'bg-on-accent/20 text-on-accent' : 'text-on-accent/70 hover:text-on-accent')}
              >
                {c.label}
              </button>
            ))}
            <span className="w-px h-5 bg-on-accent/20 mx-0.5" aria-hidden />
            <button
              type="button"
              onClick={toggleFollow}
              aria-pressed={follow}
              title={follow ? 'The camera follows every attack (from the hacker to the alert email) and every training run, step by step. Click to stop.' : 'Click to let the camera follow attacks and training runs'}
              className={clsx('inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px]', follow ? 'bg-red-500/80 text-on-accent' : 'text-on-accent/70 hover:text-on-accent')}
            >
              {follow ? <Video className="w-3.5 h-3.5" aria-hidden /> : <VideoOff className="w-3.5 h-3.5" aria-hidden />}
              Follow attacks
            </button>
          </div>
          {snap?.cinema && (
            <div className="absolute inset-x-0 bottom-14 z-30 flex justify-center px-4 pointer-events-none">
              <div
                role="status"
                aria-label={snap.cinema.kind === 'attack' ? 'Attack walkthrough' : 'Training walkthrough'}
                className="pointer-events-auto max-w-[min(92%,760px)] rounded-2xl bg-black/70 backdrop-blur px-4 py-2.5 shadow-2xl"
              >
                <div className="flex items-center gap-3">
                  <span className="relative flex w-2.5 h-2.5 shrink-0" aria-hidden>
                    <span className={clsx('absolute inline-flex h-full w-full rounded-full opacity-60 animate-ping', snap.cinema.kind === 'attack' ? 'bg-red-500' : 'bg-sky-400')} />
                    <span className={clsx('relative inline-flex w-2.5 h-2.5 rounded-full', snap.cinema.kind === 'attack' ? 'bg-red-500' : 'bg-sky-400')} />
                  </span>
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-on-accent/60 shrink-0">
                    {snap.cinema.kind === 'attack' ? 'Live' : 'Training'} · {snap.cinema.index} / {snap.cinema.total}
                  </span>
                  <span className="text-[13px] font-semibold text-on-accent line-clamp-2" data-testid="cinema-caption">{snap.cinema.caption}</span>
                  <button
                    type="button"
                    onClick={() => world.current?.stopCinema()}
                    className="ml-auto inline-flex items-center gap-1 rounded-lg border border-on-accent/25 px-2 py-1 text-[11.5px] text-on-accent/90 hover:bg-on-accent/10 shrink-0"
                    title="Stop following and move the camera yourself"
                  >
                    <Hand className="w-3.5 h-3.5" aria-hidden /> Take control
                  </button>
                </div>
                {snap.cinema.detail && (
                  <p className="mt-1 pl-[22px] text-[12px] leading-snug text-on-accent/80 line-clamp-3" data-testid="cinema-detail">
                    <span className="text-on-accent/50">On screen: </span>
                    {snap.cinema.detail}
                  </p>
                )}
                <ol className="mt-2 pl-[22px] flex flex-wrap items-center gap-x-1 gap-y-1" aria-label="Steps">
                  {snap.cinema.steps.map((st, n) => (
                    <li key={st.key} className="flex items-center gap-1" aria-current={st.state === 'current' ? 'step' : undefined}>
                      {n > 0 && <span className={clsx('w-2.5 h-px', st.state === 'todo' ? 'bg-on-accent/20' : 'bg-on-accent/50')} aria-hidden />}
                      <span
                        className={clsx(
                          'rounded-full px-1.5 py-px text-[10.5px] whitespace-nowrap',
                          st.state === 'current' && (snap.cinema!.kind === 'attack' ? 'bg-red-500/85 text-on-accent font-semibold' : 'bg-sky-500/85 text-on-accent font-semibold'),
                          st.state === 'done' && 'text-on-accent/70',
                          st.state === 'todo' && 'text-on-accent/35',
                        )}
                      >
                        {st.state === 'done' ? '✓ ' : ''}
                        {st.label}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          )}
          <span
            className="absolute right-3 top-3 grid place-items-center w-8 h-8 rounded-xl bg-black/55 backdrop-blur text-on-accent/80"
            title="Drag to orbit · right-drag to move · scroll to zoom · WASD to walk · double-click the floor to go there · click an agent to follow"
            aria-label="3D controls help"
            role="img"
          >
            <HelpCircle className="w-4 h-4" aria-hidden />
          </span>
          {beats.length > 0 && (
            <div className="absolute left-3 bottom-3 flex items-center gap-1 rounded-xl bg-black/55 backdrop-blur px-1.5 py-1" role="toolbar" aria-label="Playback">
              <button type="button" className="p-1.5 rounded-lg text-on-accent/90 hover:bg-on-accent/10" onClick={() => world.current?.setPaused(!snap?.paused)} aria-label={snap?.paused ? 'Resume' : 'Pause'}>
                {snap?.paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
              </button>
              <button type="button" className="p-1.5 rounded-lg text-on-accent/90 hover:bg-on-accent/10" onClick={() => world.current?.replay(0)} aria-label="Replay the last training">
                <RotateCcw className="w-4 h-4" />
              </button>
              <button type="button" className="p-1.5 rounded-lg text-on-accent/90 hover:bg-on-accent/10" onClick={() => world.current?.goLive()} aria-label={story.running ? 'Jump to live' : 'Skip to the end'}>
                {story.running ? <Radio className="w-4 h-4" /> : <SkipForward className="w-4 h-4" />}
              </button>
              <span className="w-px h-5 bg-on-accent/20 mx-0.5" />
              {[1, 2, 4].map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => world.current?.setSpeed(sp)}
                  aria-pressed={snap?.speed === sp}
                  className={clsx('px-1.5 py-0.5 rounded-md text-[11px] font-mono', snap?.speed === sp ? 'bg-on-accent/20 text-on-accent' : 'text-on-accent/70 hover:text-on-accent')}
                >
                  {sp}×
                </button>
              ))}
            </div>
          )}
        </div>
        <aside className="flex flex-col gap-5 min-h-0 lg:h-[540px]">
          <NowCard now={now} onReview={pendingApproval[0] ? () => setReviewKey(pendingApproval[0].key) : undefined} />
          <DetectedPanel />
        </aside>
      </div>

      <SimulateBar
        onLaunch={launch}
        launching={simulate.isPending ? (simulate.variables?.key ?? null) : null}
        activeKey={snap?.soc.attack?.key ?? null}
        status={feed.status}
        onStatus={feed.setStatus}
      />

      <details className="group rounded-2xl border border-white/[0.07] bg-panel">
        <summary className="flex items-center gap-2 cursor-pointer list-none px-5 py-3.5 text-[13px] font-semibold text-white">
          <ChevronRight className="w-4 h-4 text-neutral-500 transition-transform group-open:rotate-90" aria-hidden />
          Live logs
          <span className="text-[12px] font-normal text-neutral-500">{feed.streaming ? 'traffic flowing' : 'idle'}</span>
        </summary>
        <div className="px-5 pb-5">
          <LiveLogTail logs={feed.logs} streaming={feed.streaming} />
        </div>
      </details>

      {beats.length > 0 && (
        <details className="group rounded-2xl border border-white/[0.07] bg-panel">
          <summary className="flex items-center gap-2 cursor-pointer list-none px-5 py-3.5 text-[13px] font-semibold text-white">
            <ChevronRight className="w-4 h-4 text-neutral-500 transition-transform group-open:rotate-90" aria-hidden />
            Every training step
            <span className="text-[12px] font-normal text-neutral-500">{beats.length} steps · click one to replay it</span>
          </summary>
          <div className="px-3 pb-3">
            <BeatTimeline beats={beats} cursor={mode === 'rest' ? beats.length : cursor} onPick={(i) => world.current?.replay(i)} />
          </div>
        </details>
      )}

      <ApprovalReviewModal threatId={reviewId} onClose={() => setReviewKey(null)} onSimulate={launch} />
    </div>
  );
};
