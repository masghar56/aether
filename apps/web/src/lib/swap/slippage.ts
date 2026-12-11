/** Slippage is kept in basis points (1 bps = 0.01%). */
export const SLIPPAGE_PRESETS_BPS = [10, 50, 100] as const;
export const DEFAULT_SLIPPAGE_BPS = 50;
export const MAX_SLIPPAGE_BPS = 5_000; // 50%
export const LOW_SLIPPAGE_WARN_BPS = 5; // under 0.05%
export const HIGH_SLIPPAGE_WARN_BPS = 500; // over 5%

export type SlippageCheck =
  | { readonly ok: false; readonly error: string }
  | { readonly ok: true; readonly bps: number; readonly warning?: string };

/** Validates a custom slippage typed as a percent ("0.5" = 0.5%). */
export function validateSlippage(input: string): SlippageCheck {
  const trimmed = input.trim();
  if (!/^\d*\.?\d*$/.test(trimmed) || trimmed === "" || trimmed === ".") {
    return { ok: false, error: "Enter a percentage, like 0.5" };
  }
  const pct = Number(trimmed);
  if (!(pct > 0)) return { ok: false, error: "Slippage must be above 0%" };
  const bps = Math.round(pct * 100);
  if (bps < 1) return { ok: false, error: "The smallest setting is 0.01%" };
  if (bps > MAX_SLIPPAGE_BPS) return { ok: false, error: "Slippage can't exceed 50%" };
  return { ok: true, bps, warning: slippageWarning(bps) };
}

export function slippageWarning(bps: number): string | undefined {
  if (bps < LOW_SLIPPAGE_WARN_BPS) {
    return "Below 0.05%, almost any price movement makes the swap fail.";
  }
  if (bps > HIGH_SLIPPAGE_WARN_BPS) {
    return "Above 5%, a bot can front-run your swap and you may get a much worse price.";
  }
  return undefined;
}

/** Least you'll accept for an exact-input swap. */
export function minimumOut(amountOut: bigint, bps: number): bigint {
  return (amountOut * BigInt(10_000 - bps)) / 10_000n;
}

/** Most you'll pay for an exact-output swap. */
export function maximumIn(amountIn: bigint, bps: number): bigint {
  return (amountIn * BigInt(10_000 + bps)) / 10_000n;
}

export const DEFAULT_DEADLINE_MIN = 20;

export function validateDeadline(
  input: string,
): { ok: true; minutes: number } | { ok: false; error: string } {
  if (!/^\d+$/.test(input.trim())) return { ok: false, error: "Whole minutes, like 20" };
  const minutes = Number(input);
  if (minutes < 1) return { ok: false, error: "At least 1 minute" };
  if (minutes > 4320) return { ok: false, error: "At most 3 days (4320 minutes)" };
  return { ok: true, minutes };
}
