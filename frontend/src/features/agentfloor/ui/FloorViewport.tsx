import React, { useEffect, useRef, useState } from 'react';
import type { AgentId } from '../agents';
import type { FloorSnapshot, OfficeWorld, Story } from '../engine/world';

/** Hosts the three.js office. The engine is loaded on demand and torn down with the component. */
export const FloorViewport: React.FC<{
  story: Story;
  onSnapshot: (s: FloorSnapshot) => void;
  onSelect: (a: AgentId | null) => void;
  onReady: (w: OfficeWorld | null) => void;
}> = ({ story, onSnapshot, onSelect, onReady }) => {
  const host = useRef<HTMLDivElement>(null);
  const world = useRef<OfficeWorld | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const cb = useRef({ onSnapshot, onSelect, onReady });
  cb.current = { onSnapshot, onSelect, onReady };
  const storyRef = useRef(story);
  storyRef.current = story;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const mod = await import('../engine/world');
        if (cancelled || !host.current) return;
        if (!mod.webglAvailable()) {
          setError('3D needs WebGL, which this browser has turned off. The timeline and narration still follow the pipeline.');
          setLoading(false);
          return;
        }
        const w = new mod.OfficeWorld(host.current, {
          onSnapshot: (s) => cb.current.onSnapshot(s),
          onSelect: (a) => cb.current.onSelect(a),
        });
        world.current = w;
        w.setStory(storyRef.current);
        cb.current.onReady(w);
        setLoading(false);
      } catch (e) {
        if (!cancelled) {
          setError(`The 3D office could not start (${(e as Error).message}).`);
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      cb.current.onReady(null);
      world.current?.dispose();
      world.current = null;
    };
  }, []);

  useEffect(() => {
    world.current?.setStory(story);
  }, [story]);

  return (
    <div ref={host} className="absolute inset-0" data-testid="agent-floor-canvas">
      {loading && !error && (
        <div className="absolute inset-0 grid place-items-center text-[12px] text-neutral-500">
          <span className="animate-pulse">Opening the office…</span>
        </div>
      )}
      {error && <div className="absolute inset-0 grid place-items-center p-6 text-center text-[12px] text-neutral-400">{error}</div>}
    </div>
  );
};
