import { useEffect, useRef } from "react";

/**
 * Runs `frame(dtMs, nowMs)` on every animation frame while `active`. The loop is cancelled on
 * unmount and whenever `active` turns false: no requestAnimationFrame survives its component.
 */
export function useRafLoop(frame: (dtMs: number, nowMs: number) => void, active: boolean): void {
  const ref = useRef(frame);
  useEffect(() => {
    ref.current = frame;
  });
  useEffect(() => {
    if (!active || typeof requestAnimationFrame !== "function") return;
    let id = 0;
    let last: number | undefined;
    const tick = (now: number) => {
      const dt = last === undefined ? 0 : now - last;
      last = now;
      ref.current(dt, now);
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [active]);
}
