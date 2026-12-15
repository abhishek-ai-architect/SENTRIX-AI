import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { clsx } from 'clsx';
import { Building2, Camera, Maximize2, Minimize2, Pause, Play, Radio, RotateCcw, SkipForward } from 'lucide-react';
import { api } from '@/services/api/apiClient';
import { useAuthStore } from '@/stores/authStore';
import { useNotificationStore } from '@/stores/notificationStore';
import type { ThreatPipelineRun } from '@/types';
import { StopTrainingButton } from '@/features/knowledge/components/StopTrainingButton';
import type { AgentId } from './agents';
import type { CameraPreset, FloorSnapshot, OfficeWorld, Story } from './engine/world';
import { whatsNext } from './handover';
import type { SocLog } from './soc';
import { boardThreats, buildStoryboard, deriveBoard } from './storyboard';
import { ApprovalReviewModal } from './ui/ApprovalReviewModal';
import { LiveLogTail } from './ui/LiveLogTail';
import { SimulatePanel } from './ui/SimulatePanel';
import { useSocFeed } from './ui/useSocFeed';
import { useDispatchFeed } from './ui/useDispatchFeed';
import { AgentRoster } from './ui/AgentRoster';
import { BeatTimeline } from './ui/BeatTimeline';
import { FloorViewport } from './ui/FloorViewport';
import { NarrationPanel } from './ui/NarrationPanel';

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

const CAMERAS: { key: CameraPreset; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'board', label: 'Threat board' },
  { key: 'library', label: 'Library' },
  { key: 'redteam', label: 'Red team' },
  { key: 'outbox', label: 'Email outbox' },
];

/** Close-ups of every monitor and fixture. */
const VIEWS: { key: CameraPreset; label: string }[] = [
  { key: 'analyst', label: 'Threat Analyst monitor' },
  { key: 'detection', label: 'Detection Engineer monitor' },
  { key: 'engineer', label: 'Emulation Engineer monitor' },
  { key: 'judge', label: 'Judge monitor' },
  { key: 'desks', label: 'Back-wall desks' },
  { key: 'sandbox', label: 'Sandbox racks' },
  { key: 'approval', label: 'Approval tray' },
  { key: 'standup', label: 'Meeting table' },
];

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
    }),
    [catalog, threats, docs],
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
      world.current?.camera3('redteam');
      setCamera('redteam');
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

  const select = useCallback((id: AgentId | null) => {
    setSelected(id);
    world.current?.select(id);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setFullscreen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const mode = snap?.mode ?? (story.running ? 'live' : 'rest');
  const cursor = snap ? (mode === 'rest' ? beats.length - 1 : snap.cursor) : beats.length - 1;
  const beat = beats[Math.max(0, Math.min(cursor, beats.length - 1))] ?? null;
  const board = snap?.board ?? deriveBoard(beats, beats.length);
  const runThreatKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const b of beats) for (const k of [...(b.data.newThreats ?? []), ...(b.data.knownThreats ?? [])]) keys.add(k);
    for (const b of beats) if (b.threat) keys.add(b.threat);
    if (run?.threat_key) keys.add(run.threat_key);
    return keys;
  }, [beats, run?.threat_key]);
  const outcomes = useMemo(() => catalog.filter((t) => runThreatKeys.has(t.key)), [catalog, runThreatKeys]);
  const lead = mode !== 'rest' ? (beat?.agent ?? null) : null;
  const next = useMemo(() => (mode !== 'rest' ? whatsNext(beat, story.running) : null), [mode, beat, story.running]);
  const stoppable = run?.status === 'RUNNING' && run.trigger === 'TRAINING' && !!run.document_id && (role === 'admin' || role === 'analyst');
  const approvalLink = run ? `/knowledge/detections?tab=threats${run.threat_key ? `&threat=${encodeURIComponent(run.threat_key)}` : '&filter=pending'}` : null;

  return (
    <div className={clsx('flex flex-col gap-3', fullscreen ? 'fixed inset-0 z-50 p-4 bg-[#0B0D12]' : 'min-h-[calc(100vh-7.5rem)]')}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Building2 className="w-5 h-5 text-indigo-400" aria-hidden />
            <h2 className="text-lg font-bold text-white">Agent Floor</h2>
            <span
              className={clsx(
                'px-1.5 py-0.5 rounded border text-[10px] font-mono uppercase',
                mode === 'live' ? 'text-[#ff8a85] border-[#ff5f57]/40 bg-[#ff5f57]/10' : mode === 'replay' ? 'text-sky-300 border-sky-500/30 bg-sky-500/10' : 'text-neutral-400 border-white/10',
              )}
            >
              {mode === 'live' ? '● Live' : mode === 'replay' ? 'Replay' : 'End state'}
            </span>
            {snap && snap.effectiveSpeed > snap.speed && <span className="text-[10px] font-mono text-neutral-500">catching up ×{snap.effectiveSpeed.toFixed(1)}</span>}
          </div>
          <p className="text-xs text-neutral-400 mt-0.5">Your AI security team, live: they act out every training step, monitor the live logs, and catch the threats you simulate.</p>
        </div>
        <div className="flex items-center gap-2">
          {stoppable && run?.document_id && <StopTrainingButton documentId={run.document_id} title={run.document_title ?? 'this document'} size="md" />}
          <button
            type="button"
            onClick={() => setFullscreen((f) => !f)}
            className="p-2 rounded-lg text-neutral-400 hover:text-white bg-[#12151E] border border-white/[0.06]"
            aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}
          >
            {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <AgentRoster agents={snap?.agents ?? null} lead={lead} selected={selected} onSelect={select} />

      <div className={clsx('grid gap-3 min-h-0', fullscreen ? 'flex-1 grid-cols-[1fr_320px]' : 'grid-cols-1 lg:grid-cols-[1fr_300px]')}>
        <div className={clsx('relative rounded-2xl overflow-hidden border border-white/[0.06] bg-[#10141f]', fullscreen ? 'min-h-0' : 'h-[600px]')}>
          <FloorViewport story={story} onSnapshot={setSnap} onSelect={setSelected} onReady={onReady} />
          {/* playback controls */}
          <div className="absolute left-3 bottom-3 flex items-center gap-1 rounded-xl bg-black/55 backdrop-blur px-1.5 py-1 border border-white/10" role="toolbar" aria-label="Playback">
            <button type="button" className="p-1.5 rounded-lg text-neutral-200 hover:bg-white/10" onClick={() => world.current?.setPaused(!snap?.paused)} aria-label={snap?.paused ? 'Resume' : 'Pause'}>
              {snap?.paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
            </button>
            <button type="button" className="p-1.5 rounded-lg text-neutral-200 hover:bg-white/10 disabled:opacity-40" disabled={beats.length === 0} onClick={() => world.current?.replay(0)} aria-label="Replay from the start">
              <RotateCcw className="w-4 h-4" />
            </button>
            <button type="button" className="p-1.5 rounded-lg text-neutral-200 hover:bg-white/10 disabled:opacity-40" disabled={beats.length === 0} onClick={() => world.current?.goLive()} aria-label={story.running ? 'Jump to live' : 'Skip to the end'}>
              {story.running ? <Radio className="w-4 h-4" /> : <SkipForward className="w-4 h-4" />}
            </button>
            <span className="w-px h-5 bg-white/10 mx-0.5" />
            {[1, 2, 4].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => world.current?.setSpeed(s)}
                aria-pressed={snap?.speed === s}
                className={clsx('px-1.5 py-0.5 rounded-md text-[11px] font-mono', snap?.speed === s ? 'bg-white/15 text-white' : 'text-neutral-400 hover:text-white')}
              >
                {s}×
              </button>
            ))}
          </div>
          <div className="absolute right-3 top-3 flex items-center gap-1 rounded-xl bg-black/55 backdrop-blur px-1.5 py-1 border border-white/10" role="toolbar" aria-label="Camera">
            <Camera className="w-3.5 h-3.5 text-neutral-400 mx-1" aria-hidden />
            {CAMERAS.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => flyTo(c.key)}
                aria-pressed={camera === c.key && !selected}
                className={clsx('px-2 py-0.5 rounded-md text-[11px]', camera === c.key && !selected ? 'bg-white/15 text-white' : 'text-neutral-400 hover:text-white')}
              >
                {c.label}
              </button>
            ))}
            <label className="sr-only" htmlFor="floor-view">Close-up</label>
            <select
              id="floor-view"
              value={VIEWS.some((v) => v.key === camera) && !selected ? camera : ''}
              onChange={(e) => e.target.value && flyTo(e.target.value as CameraPreset)}
              className="rounded-md bg-transparent text-[11px] text-neutral-300 hover:text-white px-1 py-0.5 border border-white/10"
            >
              <option value="" className="bg-[#12151E]">Monitors…</option>
              {VIEWS.map((v) => (
                <option key={v.key} value={v.key} className="bg-[#12151E]">{v.label}</option>
              ))}
            </select>
          </div>
          <p className="absolute right-3 bottom-3 max-w-[60%] text-right text-[10px] text-neutral-400 bg-black/45 rounded-md px-2 py-1">
            Drag: orbit · Right-drag: move · Scroll: zoom to cursor · WASD: walk · Q/E: turn · Double-click floor: go there
          </p>
          {waitingForDoc && (
            <div className="absolute inset-x-0 top-14 mx-auto w-fit rounded-xl bg-black/65 backdrop-blur border border-white/10 px-4 py-2.5 text-[12px] text-neutral-200 flex items-center gap-2" role="status">
              <span className="w-2 h-2 rounded-full bg-[#ff5f57] animate-pulse" aria-hidden />
              Waiting for a training worker to pick up the document. The agents start as soon as it does.
            </div>
          )}
        </div>
        <aside className={clsx('min-h-0', fullscreen ? '' : 'lg:h-[600px]')}>
          <NarrationPanel
            beat={beats.length ? beat : null}
            board={board}
            ended={mode === 'rest' && !story.running}
            approvalLink={approvalLink}
            outcomes={outcomes}
            agents={snap?.agents ?? null}
            lead={lead}
            next={next}
            soc={snap?.soc ?? null}
            onReview={setReviewKey}
            onSimulate={launch}
          />
        </aside>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 items-start">
        <SimulatePanel
          status={feed.status}
          onStatus={feed.setStatus}
          activeKey={snap?.soc.attack?.key ?? null}
          launching={simulate.isPending ? (simulate.variables?.key ?? null) : null}
          onLaunch={launch}
          pending={pendingApproval}
          onReview={setReviewKey}
        />
        <LiveLogTail logs={feed.logs} streaming={feed.streaming} />
      </div>

      <ApprovalReviewModal threatId={reviewId} onClose={() => setReviewKey(null)} onSimulate={launch} />

      <section aria-label="Timeline" className="rounded-xl border border-white/[0.06] bg-[#0B0E15] p-2">
        <BeatTimeline beats={beats} cursor={mode === 'rest' ? beats.length : cursor} onPick={(i) => world.current?.replay(i)} />
      </section>
    </div>
  );
};
