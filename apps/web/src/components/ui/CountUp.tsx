import { useCountUp } from "@/hooks/useCountUp";
import { useMotionLevel } from "@/hooks/useMotionPrefs";

/**
 * A number that counts to new values instead of snapping. At rest it renders `text` exactly
 * (the caller's own formatting); only the frames in between use `format`. Off under
 * prefers-reduced-motion. Never use it for a value being typed, or for the farm reward ticker
 * (that one has its own never-backwards logic).
 */
export function CountUp(p: {
  value: number;
  text: string;
  format: (v: number) => string;
  className?: string;
}) {
  const level = useMotionLevel();
  const shown = useCountUp(p.value, level !== "none");
  return <span className={p.className}>{shown === undefined ? p.text : p.format(shown)}</span>;
}
