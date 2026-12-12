import { motion } from "framer-motion";
import { cn } from "@/lib/cn";
import { Icon } from "./Icon";

/**
 * Transaction lifecycle glyphs. Transform/opacity only:
 * - pending: a dot orbiting a faint ring (rotation);
 * - confirmed: a check revealed left→right by a sliding clip (translate) plus a brief burst of
 *   particles (translate + fade), ~300 ms, once;
 * - failed: the caller shakes the row (.shake); the icon itself just appears.
 */
export function TxStateIcon({
  state,
  size = 16,
  className,
  label,
}: {
  state: "pending" | "confirmed" | "failed";
  size?: number;
  className?: string;
  label?: string;
}) {
  if (state === "pending") return <OrbitLoader size={size} className={className} label={label} />;
  if (state === "confirmed") return <DrawnCheck size={size} className={className} />;
  return <Icon name="alert" size={size} className={className} />;
}

export function OrbitLoader({
  size = 16,
  className,
  label,
}: {
  size?: number;
  className?: string;
  label?: string;
}) {
  return (
    <span
      role={label ? "status" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("relative inline-block shrink-0", className)}
      style={{ width: size, height: size }}
    >
      <span className="absolute inset-0 rounded-full border border-current opacity-25" />
      <span className="absolute inset-0 animate-spin [animation-duration:1.1s]">
        <span
          className="absolute top-0 left-1/2 rounded-full bg-current shadow-[0_0_8px_currentColor]"
          style={{
            width: size / 4,
            height: size / 4,
            marginLeft: -size / 8,
            marginTop: -size / 16,
          }}
        />
      </span>
    </span>
  );
}

const BURST = Array.from({ length: 8 }, (_, i) => (i / 8) * Math.PI * 2);

export function DrawnCheck({ size = 16, className }: { size?: number; className?: string }) {
  const ease = [0.2, 0.8, 0.2, 1] as const;
  return (
    <span
      aria-hidden="true"
      data-testid="drawn-check"
      className={cn("relative inline-flex shrink-0", className)}
      style={{ width: size, height: size }}
    >
      {BURST.map((a) => (
        <motion.span
          key={a}
          className="absolute top-1/2 left-1/2 size-1 rounded-full bg-current"
          style={{ marginLeft: -2, marginTop: -2 }}
          initial={{ x: 0, y: 0, opacity: 0.9, scale: 1 }}
          animate={{ x: Math.cos(a) * size, y: Math.sin(a) * size, opacity: 0, scale: 0.4 }}
          transition={{ duration: 0.3, ease, delay: 0.12 }}
        />
      ))}
      {/* Revealed left→right: the clip slides in from the left while the check inside slides
          the other way, so the check stays put and appears drawn from its start. */}
      <motion.span
        className="relative inline-flex overflow-hidden"
        initial={{ x: -size }}
        animate={{ x: 0 }}
        transition={{ duration: 0.24, ease }}
      >
        <motion.span
          className="inline-flex"
          initial={{ x: size }}
          animate={{ x: 0 }}
          transition={{ duration: 0.24, ease }}
        >
          <Icon name="check" size={size} />
        </motion.span>
      </motion.span>
    </span>
  );
}
