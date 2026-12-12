import { useEffect, useRef } from "react";
import {
  canvasDpr,
  easeToward,
  LAYER_PARALLAX,
  makeStars,
  starCount,
  stepStars,
  type Star,
} from "@/lib/motion/starfield";

/**
 * Canvas starfield: three depths drifting slowly, with a gentle parallax toward the cursor.
 * DPR capped at 2; fewer points on small screens; the RAF loop stops while the tab is hidden
 * or the canvas is offscreen or a modal is open, and is cancelled on unmount. Only mounted at motion level "full".
 */
export function Starfield() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    let stars: Star[] = [];
    let w = 0;
    let h = 0;
    let dpr = 1;
    const resize = () => {
      w = window.innerWidth;
      h = window.innerHeight;
      dpr = canvasDpr(window.devicePixelRatio);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      const n = starCount(w, h);
      if (n !== stars.length) stars = makeStars(n);
    };
    resize();

    const target = { x: 0, y: 0 };
    const par = { x: 0, y: 0 };
    const onPointer = (e: PointerEvent) => {
      target.x = (e.clientX / Math.max(1, w)) * 2 - 1;
      target.y = (e.clientY / Math.max(1, h)) * 2 - 1;
    };

    let raf = 0;
    let last: number | undefined;
    let visible = true;
    let onscreen = true;
    let underModal = false;
    const draw = (now: number) => {
      const dt = last === undefined ? 0 : (now - last) / 1000;
      last = now;
      stepStars(stars, dt);
      par.x = easeToward(par.x, target.x, dt);
      par.y = easeToward(par.y, target.y, dt);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const t = now / 1000;
      for (const s of stars) {
        const p = LAYER_PARALLAX[s.layer];
        const x = s.x * w - par.x * p;
        const y = s.y * h - par.y * p;
        // Slow twinkle, ±25%.
        ctx.globalAlpha = s.alpha * (0.75 + 0.25 * Math.sin(t * 0.8 + s.phase));
        ctx.fillStyle = s.layer === 2 ? "#cfeffc" : "#aab8e8";
        ctx.fillRect(x - s.r, y - s.r, s.r * 2, s.r * 2);
      }
      raf = requestAnimationFrame(draw);
    };
    const start = () => {
      if (raf || !visible || !onscreen || underModal) return;
      last = undefined;
      raf = requestAnimationFrame(draw);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };
    const onVisibility = () => {
      visible = document.visibilityState !== "hidden";
      if (visible) start();
      else stop();
    };
    let io: IntersectionObserver | undefined;
    if (typeof IntersectionObserver === "function") {
      io = new IntersectionObserver(([entry]) => {
        onscreen = entry?.isIntersecting ?? true;
        if (onscreen) start();
        else stop();
      });
      io.observe(canvas);
    }

    // Paused while a modal is open (Modal sets html[data-modals]).
    const root = document.documentElement;
    const syncModal = () => {
      underModal = root.dataset.modals !== undefined;
      if (underModal) stop();
      else start();
    };
    const mo = typeof MutationObserver === "function" ? new MutationObserver(syncModal) : undefined;
    mo?.observe(root, { attributes: true, attributeFilter: ["data-modals"] });
    syncModal();

    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onPointer, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    onVisibility();
    start();
    return () => {
      stop();
      io?.disconnect();
      mo?.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      data-testid="starfield"
      className="pointer-events-none fixed inset-0 size-full"
    />
  );
}
