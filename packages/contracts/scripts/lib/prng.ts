/**
 * Deterministic PRNG (mulberry32), so "random" runs are reproducible from their seed.
 * Shared by the tests (test/utils.ts re-exports it) and the scripts.
 */
export function prng(seed: number) {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    /** Uniform integer in [0, n). */
    int: (n: number) => Math.floor(next() * n),
    /** Uniform bigint in [min, max], with ~1e-6 resolution of the span. */
    bigint: (min: bigint, max: bigint) =>
      min + ((max - min) * BigInt(Math.floor(next() * 1_000_000))) / 1_000_000n,
    bool: () => next() < 0.5,
  };
}
