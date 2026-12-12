import { cn } from "@/lib/cn";

/**
 * Loading placeholder. Size it like the figure it stands in for (same height as the text's line
 * box, a width in `ch` of that font) so nothing jumps when the real value arrives. The shimmer
 * slides on transform and stops under prefers-reduced-motion (index.css).
 */
export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn("skeleton inline-block rounded-md", className)} />;
}
