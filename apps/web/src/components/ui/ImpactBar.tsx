import { motion } from "framer-motion";
import { impactBarFraction } from "@/lib/motion/tween";

const TICKS = [0.25, 0.55, 0.85]; // 1%, 5%, 15% (impactBarFraction)

/**
 * Price impact as a bar that fills and shifts colour across the tiers (teal → amber → red).
 * Transform only: an outer clip slides in from the left while the gradient inside slides the
 * other way, so the gradient stays fixed to the track and the fill's leading edge takes the
 * colour of the tier it has reached.
 */
export function ImpactBar({ pct }: { pct: number }) {
  const f = impactBarFraction(pct);
  const t = { type: "spring", stiffness: 260, damping: 32 } as const;
  return (
    <span
      aria-hidden="true"
      data-testid="impact-bar"
      data-fill={f.toFixed(3)}
      className="relative mt-1 block h-1.5 w-28 overflow-hidden rounded-full bg-line"
    >
      <motion.span
        className="absolute inset-0 overflow-hidden rounded-full"
        initial={{ x: "-100%" }}
        animate={{ x: `${(f - 1) * 100}%` }}
        transition={t}
      >
        <motion.span
          className="absolute inset-0 bg-[linear-gradient(90deg,var(--color-primary)_0%,var(--color-primary)_24%,var(--color-warning)_40%,var(--color-negative)_62%,var(--color-negative)_100%)]"
          initial={{ x: "100%" }}
          animate={{ x: `${(1 - f) * 100}%` }}
          transition={t}
        />
      </motion.span>
      {TICKS.map((x) => (
        <span
          key={x}
          className="absolute inset-y-0 w-px bg-bg/70"
          style={{ left: `${x * 100}%` }}
        />
      ))}
    </span>
  );
}
