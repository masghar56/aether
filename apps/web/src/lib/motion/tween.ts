/**
 * PURE motion helpers. Count-ups and bars use these so their bounds can be unit-tested.
 */

/** Decelerating curve, exactly 0 at t=0 and 1 at t=1. */
export function easeOutCubic(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return 1 - (1 - c) ** 3;
}

/**
 * The value shown `elapsedMs` into a count-up from `from` to `to`. Always inside
 * [min(from, to), max(from, to)], whatever elapsedMs is (negative, NaN-free, past the end).
 */
export function tweenAt(from: number, to: number, elapsedMs: number, durationMs: number): number {
  if (!(durationMs > 0) || !(elapsedMs > 0)) return elapsedMs > 0 ? to : from;
  if (elapsedMs >= durationMs) return to;
  const v = from + (to - from) * easeOutCubic(elapsedMs / durationMs);
  // Float rounding must not step outside the range.
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  return Math.min(hi, Math.max(lo, v));
}

/** Count-up duration: UI feedback stays under 300 ms. */
export const COUNT_UP_MS = 260;

/**
 * Position of a price impact on the bar, 0–1. Piecewise so each tier gets a visible share:
 * 0–1% (quiet) → 0–0.25, 1–5% (amber) → 0.25–0.55, 5–15% (red) → 0.55–0.85, >15% → to 1 at 30%.
 */
export function impactBarFraction(pct: number): number {
  if (!(pct > 0)) return 0;
  const stops: readonly [number, number][] = [
    [0, 0],
    [1, 0.25],
    [5, 0.55],
    [15, 0.85],
    [30, 1],
  ];
  for (let i = 1; i < stops.length; i++) {
    const [x1, y1] = stops[i] as [number, number];
    const [x0, y0] = stops[i - 1] as [number, number];
    if (pct <= x1) return y0 + ((pct - x0) / (x1 - x0)) * (y1 - y0);
  }
  return 1;
}
