import { useSyncExternalStore } from "react";
import { useEffectsSettings } from "@/stores/effectsStore";

const QUERY = "(prefers-reduced-motion: reduce)";

function mql(): MediaQueryList | undefined {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(QUERY)
    : undefined;
}

/** The OS "reduce motion" setting, read now (for code outside React, e.g. a RAF start). */
export function prefersReducedMotion(): boolean {
  return mql()?.matches ?? false;
}

function subscribe(onChange: () => void): () => void {
  const m = mql();
  if (!m) return () => undefined;
  m.addEventListener?.("change", onChange);
  return () => m.removeEventListener?.("change", onChange);
}

/** Live prefers-reduced-motion: every animation is off when true, canvas included. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, prefersReducedMotion, () => false);
}

/**
 * Motion levels:
 * - "full": everything, ambient included;
 * - "functional": "Reduce effects" is on → no canvas, no ambient loops, UI transitions kept;
 * - "none": prefers-reduced-motion → nothing moves (static gradient background).
 */
export type MotionLevel = "full" | "functional" | "none";

export function useMotionLevel(): MotionLevel {
  const reduced = usePrefersReducedMotion();
  const reduceEffects = useEffectsSettings((s) => s.reduceEffects);
  return reduced ? "none" : reduceEffects ? "functional" : "full";
}
