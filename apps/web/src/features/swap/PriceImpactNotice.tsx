import { useId } from "react";
import { cn } from "@/lib/cn";
import { formatPercent } from "@/lib/format";
import type { ImpactTier } from "@/lib/swap/math";

/**
 * Calm, accurate copy for each tier. Price impact is the pool moving because of *this* trade;
 * it's not a fee and not slippage. Our wrapped-native pools are small on purpose (faucet
 * funded), which is said plainly when the route uses one.
 */
export function PriceImpactNotice(p: {
  tier: ImpactTier;
  pct: number;
  expertMode: boolean;
  wrappedSymbol: string | undefined;
  accepted: boolean;
  onAcceptedChange: (v: boolean) => void;
}) {
  const id = useId();
  if (p.tier === "low") return null;
  const pct = formatPercent(p.pct);
  const shallowNote = p.wrappedSymbol
    ? ` The ${p.wrappedSymbol} pools on this testnet are deliberately small (they're funded from faucets), so even modest trades move them.`
    : "";

  let text: string;
  if (p.tier === "medium") {
    text = `This trade moves the pool price by ${pct}, so you'll receive a little less than the current rate.`;
  } else if (p.tier === "high") {
    text = `Price impact is ${pct}: the pool is small compared with this trade, so your rate is noticeably worse than the current price. A smaller amount gets a better rate.`;
  } else if (p.expertMode) {
    text = `Price impact is ${pct}. Expert mode allows this, but you'll receive far less than the current rate.`;
  } else {
    text = `Price impact is ${pct}, above the 15% limit, so this swap is turned off. Try a smaller amount (expert mode in settings allows it).`;
  }

  return (
    <div
      role="status"
      className={cn(
        "rounded-2xl border p-3 text-sm",
        p.tier === "medium"
          ? "border-warning/30 bg-warning-soft text-warning"
          : "border-negative/30 bg-negative-soft text-negative",
      )}
    >
      <p>
        {text}
        {shallowNote}
      </p>
      {p.tier === "high" && !p.expertMode && (
        <label htmlFor={id} className="mt-2 flex items-start gap-2.5">
          <input
            id={id}
            type="checkbox"
            checked={p.accepted}
            onChange={(e) => p.onAcceptedChange(e.target.checked)}
            className="mt-0.5 size-4 accent-[var(--color-negative)]"
          />
          I accept a {pct} price impact on this swap.
        </label>
      )}
    </div>
  );
}
