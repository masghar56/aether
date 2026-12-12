import { useEffect, useRef, useState } from "react";
import { COUNT_UP_MS, tweenAt } from "@/lib/motion/tween";

/**
 * Counts from the value on screen to `target` over COUNT_UP_MS instead of snapping. Returns the
 * in-between number while moving and `undefined` at rest, so callers render their exact final
 * text at rest. Every frame lies between the value shown when the target changed and the
 * target (a retarget mid-flight starts from where the number is, not from the old target).
 *
 * Disabled (`enabled` false, reduced motion, first render, non-finite values) = always at rest.
 */
export function useCountUp(target: number, enabled: boolean): number | undefined {
  const [shown, setShown] = useState<number | undefined>(undefined);
  const onScreen = useRef(target);
  const mounted = useRef(false);

  useEffect(() => {
    const from = onScreen.current;
    if (!mounted.current || !enabled || !Number.isFinite(target) || !Number.isFinite(from)) {
      mounted.current = true;
      onScreen.current = target;
      return;
    }
    if (from === target || typeof requestAnimationFrame !== "function") {
      onScreen.current = target;
      return;
    }
    let id = 0;
    let start: number | undefined;
    const tick = (now: number) => {
      start ??= now;
      const elapsed = now - start;
      const v = tweenAt(from, target, elapsed, COUNT_UP_MS);
      onScreen.current = v;
      if (elapsed >= COUNT_UP_MS) {
        setShown(undefined);
        return;
      }
      setShown(v);
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(id);
      // Interrupted: the next target counts from wherever we stopped (onScreen keeps it).
    };
  }, [target, enabled]);

  return enabled ? shown : undefined;
}
