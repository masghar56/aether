import type { ReactNode } from "react";
import { MotionConfig } from "framer-motion";

/**
 * Respects the OS "reduce motion" setting for every framer-motion animation below it:
 * transforms and layout animations are skipped, opacity fades are kept. (CSS animations are
 * handled by the prefers-reduced-motion block in index.css.) The animation pass is phase 11.
 */
export function MotionProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
