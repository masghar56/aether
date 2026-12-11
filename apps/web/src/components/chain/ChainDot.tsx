import { cn } from "@/lib/cn";

/** Chain accent swatch. The accent color is chain data (chains.ts), hence the inline style. */
export function ChainDot({ accent, className }: { accent: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-block size-2.5 shrink-0 rounded-full", className)}
      style={{ backgroundColor: accent, boxShadow: `0 0 10px -1px ${accent}` }}
    />
  );
}
