import type { Transition } from "framer-motion";

/** The few transitions the primitives need. Tuned (and extended) in phase 11. */
export const FAST: Transition = { duration: 0.16, ease: [0.2, 0.8, 0.2, 1] };

export const popIn = {
  initial: { opacity: 0, scale: 0.97, y: 4 },
  animate: { opacity: 1, scale: 1, y: 0 },
  exit: { opacity: 0, scale: 0.98, y: 2 },
  transition: FAST,
} as const;

export const fadeIn = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
  transition: FAST,
} as const;
