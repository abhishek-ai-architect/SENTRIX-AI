/**
 * Seeded randomness for the Agent Floor: small natural variation in how long an agent types or
 * glances around. What agents *do* when the pipeline has nothing for them is not random: see
 * soc.ts (standing SOC duties, the stand-up, alerts).
 */
export type Rng = () => number;

/** Small deterministic PRNG (mulberry32), so tests can pin behaviour. */
export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
