import type { ReactNode } from "react";
import { LazyMotion, MotionConfig } from "framer-motion";

const loadFeatures = () => import("./motionFeatures").then((m) => m.default);

/**
 * Respects the OS "reduce motion" setting for every framer-motion animation below it:
 * transforms and layout animations are skipped, opacity fades are kept. (CSS animations are
 * handled by the prefers-reduced-motion block in index.css; the canvas and count-ups check
 * useMotionLevel.)
 */
export function MotionProvider({ children }: { children: ReactNode }) {
  // LazyMotion + `m.*` components: the features (animation engine, layout) arrive in their own
  // chunk. `strict` makes a stray `motion.*` (which would pull everything back in) throw.
  return (
    <LazyMotion features={loadFeatures} strict>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </LazyMotion>
  );
}
