import { cn } from "@/lib/cn";

/** Loading placeholder. The shimmer stops under prefers-reduced-motion (index.css). */
export function Skeleton({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block animate-shimmer rounded-md bg-[length:200%_100%]",
        "bg-[linear-gradient(90deg,var(--color-panel)_25%,var(--color-panel-hover)_50%,var(--color-panel)_75%)]",
        className,
      )}
    />
  );
}
