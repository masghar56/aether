/**
 * PURE starfield model: the canvas component only draws what these return.
 */

export interface Star {
  /** Position in 0–1 of the viewport. */
  x: number;
  y: number;
  /** 0 = far, 1 = mid, 2 = near: speed, size, brightness and parallax grow with depth. */
  layer: 0 | 1 | 2;
  r: number;
  alpha: number;
  /** Twinkle phase. */
  phase: number;
}

/** Small screens get far fewer points; the count also scales with area and is capped. */
export function starCount(width: number, height: number): number {
  const area = width * height;
  const perPx = width < 640 ? 1 / 9000 : 1 / 6500;
  return Math.max(30, Math.min(width < 640 ? 90 : 260, Math.round(area * perPx)));
}

/** Device pixel ratio for the canvas: never above 2 (a 3× phone would triple the fill cost). */
export function canvasDpr(devicePixelRatio: number | undefined): number {
  const d = devicePixelRatio && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(2, d);
}

/** Deterministic PRNG (mulberry32) so the field looks the same on every load. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LAYER_RADIUS = [0.5, 0.85, 1.3] as const;
const LAYER_ALPHA = [0.35, 0.55, 0.8] as const;

export function makeStars(count: number, seed = 7): Star[] {
  const rnd = prng(seed);
  const stars: Star[] = [];
  for (let i = 0; i < count; i++) {
    const roll = rnd();
    // Most stars are far away.
    const layer: Star["layer"] = roll < 0.62 ? 0 : roll < 0.9 ? 1 : 2;
    stars.push({
      x: rnd(),
      y: rnd(),
      layer,
      r: LAYER_RADIUS[layer] * (0.7 + rnd() * 0.6),
      alpha: LAYER_ALPHA[layer] * (0.6 + rnd() * 0.4),
      phase: rnd() * Math.PI * 2,
    });
  }
  return stars;
}

/** Drift speed per layer, in viewport fractions per second (slow: ~2–6 minutes to cross). */
export const LAYER_DRIFT = [0.0028, 0.0055, 0.0095] as const;
/** Parallax offset per layer, in CSS px at full pointer deflection. */
export const LAYER_PARALLAX = [4, 10, 22] as const;

/** Advances the field by dt seconds (drift up-left, wrapping). Mutates for zero allocation. */
export function stepStars(stars: Star[], dtSec: number): void {
  const dt = Math.min(0.1, Math.max(0, dtSec)); // a long pause must not teleport the field
  for (const s of stars) {
    const v = LAYER_DRIFT[s.layer];
    s.x -= v * 0.35 * dt;
    s.y -= v * dt;
    if (s.x < 0) s.x += 1;
    if (s.y < 0) s.y += 1;
  }
}

/** Eases the parallax toward the pointer (−1…1 on each axis) so it never snaps. */
export function easeToward(current: number, target: number, dtSec: number): number {
  const k = 1 - Math.exp(-Math.max(0, dtSec) * 2.5);
  return current + (target - current) * k;
}
