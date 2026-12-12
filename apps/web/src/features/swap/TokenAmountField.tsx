import { useId, useState, type ReactNode } from "react";
import { CountUp } from "@/components/ui/CountUp";
import { Icon } from "@/components/ui/Icon";
import { Skeleton } from "@/components/ui/Skeleton";
import { TokenIcon } from "@/components/ui/TokenIcon";
import { cn } from "@/lib/cn";
import { useCountUp } from "@/hooks/useCountUp";
import { useMotionLevel } from "@/hooks/useMotionPrefs";
import { formatTokenAmount, formatTokenFloat } from "@/lib/format";
import type { SwapToken } from "@/lib/swap/tokens";

export interface TokenAmountFieldProps {
  label: string;
  token: SwapToken | undefined;
  value: string;
  onChange: (value: string) => void;
  onTokenClick: () => void;
  balance: bigint | undefined;
  /** Shows a MAX button (the input side only). */
  onMax?: () => void;
  /** The value is being computed from a quote. */
  computing?: boolean;
  disabled?: boolean;
  note?: ReactNode;
  /** This side is derived from the other (liquidity): styled as the follower. */
  follower?: boolean;
  /** The value is computed (a quote), not typed here: it counts up instead of snapping. */
  derived?: boolean;
}

/** Decimal places of a typed/derived amount string, to format frames of a count-up alike. */
function decimalsOf(v: string): number {
  const i = v.indexOf(".");
  return i < 0 ? 0 : Math.min(8, v.length - i - 1);
}

export function TokenAmountField(p: TokenAmountFieldProps) {
  const id = useId();
  const [focused, setFocused] = useState(false);
  const level = useMotionLevel();
  // Never animate what's being typed: only a derived value, and only while not focused.
  const numeric = p.value === "" ? 0 : Number(p.value);
  const tween = useCountUp(numeric, Boolean(p.derived) && !focused && level !== "none");
  const shownValue =
    tween === undefined || p.value === "" ? p.value : tween.toFixed(decimalsOf(p.value));
  return (
    <div
      className={cn(
        "focus-ring-within rounded-2xl border bg-bg-raised/50 p-4 focus-within:border-primary/40",
        p.follower ? "border-dashed border-line-strong" : "border-line",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium text-ink-muted">
          {p.label}
        </label>
        {p.follower && (
          <span className="rounded-md bg-secondary-soft px-1.5 py-0.5 text-[0.65rem] font-medium tracking-wide text-secondary uppercase">
            Matched to pool ratio
          </span>
        )}
      </div>
      <div className="mt-2 flex items-center gap-3">
        {p.computing && !p.value ? (
          // Same box as the input (flex-1, one text-3xl line), a figure-sized shimmer inside.
          <span className="flex min-w-0 flex-1 items-center">
            <Skeleton className="num h-9 w-[5.5ch] text-3xl" />
          </span>
        ) : (
          <input
            id={id}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            disabled={p.disabled}
            value={shownValue}
            onChange={(e) => p.onChange(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            className={cn(
              "num min-w-0 flex-1 bg-transparent text-3xl outline-none placeholder:text-ink-subtle disabled:cursor-not-allowed",
              p.follower ? "text-ink-muted" : "text-ink",
            )}
          />
        )}
        <button
          type="button"
          onClick={p.onTokenClick}
          disabled={p.disabled}
          className="press flex h-10 shrink-0 items-center gap-2 rounded-full border border-line bg-panel py-1 pr-3 pl-1.5 font-medium hover:border-line-strong hover:bg-panel-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          {p.token ? (
            <>
              <TokenIcon symbol={p.token.symbol} size={26} />
              {p.token.symbol}
            </>
          ) : (
            <span className="pl-2 text-primary">Select token</span>
          )}
          <Icon name="chevronDown" size={16} className="text-ink-subtle" />
        </button>
      </div>
      <div className="mt-2 flex min-h-5 items-center justify-end gap-2 text-xs text-ink-muted">
        {p.token && p.balance !== undefined && (
          <>
            <span>
              Balance{" "}
              <CountUp
                className="num"
                value={Number(p.balance) / 10 ** p.token.decimals}
                text={formatTokenAmount(p.balance, p.token.decimals)}
                format={(v) => formatTokenFloat(v, p.token?.decimals ?? 18)}
              />
            </span>
            {p.onMax && p.balance > 0n && (
              <button
                type="button"
                onClick={p.onMax}
                className="rounded-md bg-primary-soft px-1.5 py-0.5 font-medium text-primary hover:text-primary-strong"
              >
                MAX
              </button>
            )}
          </>
        )}
      </div>
      {p.note && <p className="mt-1 text-right text-xs text-ink-subtle">{p.note}</p>}
    </div>
  );
}
