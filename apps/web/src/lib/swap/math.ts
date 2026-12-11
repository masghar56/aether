/**
 * Constant-product math, mirroring AetherLibrary (0.30% fee = 997/1000). Used for price impact
 * and tests; the quote itself always comes from the router (getAmountsOut / getAmountsIn).
 */
export const FEE_NUMERATOR = 997n;
export const FEE_DENOMINATOR = 1000n;
export const LP_FEE_PCT = 0.3;

export interface HopReserves {
  readonly reserveIn: bigint;
  readonly reserveOut: bigint;
}

export function getAmountOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint): bigint {
  if (amountIn <= 0n) throw new Error("amountIn must be > 0");
  if (reserveIn <= 0n || reserveOut <= 0n) throw new Error("insufficient liquidity");
  const inWithFee = amountIn * FEE_NUMERATOR;
  return (inWithFee * reserveOut) / (reserveIn * FEE_DENOMINATOR + inWithFee);
}

export function getAmountIn(amountOut: bigint, reserveIn: bigint, reserveOut: bigint): bigint {
  if (amountOut <= 0n) throw new Error("amountOut must be > 0");
  if (reserveIn <= 0n || amountOut >= reserveOut) throw new Error("insufficient liquidity");
  return (
    (reserveIn * amountOut * FEE_DENOMINATOR) / ((reserveOut - amountOut) * FEE_NUMERATOR) + 1n
  );
}

export function getAmountsOut(amountIn: bigint, hops: readonly HopReserves[]): bigint[] {
  const amounts = [amountIn];
  for (const h of hops)
    amounts.push(getAmountOut(amounts[amounts.length - 1] ?? 0n, h.reserveIn, h.reserveOut));
  return amounts;
}

export function getAmountsIn(amountOut: bigint, hops: readonly HopReserves[]): bigint[] {
  const amounts = [amountOut];
  for (let i = hops.length - 1; i >= 0; i--) {
    const h = hops[i];
    if (!h) throw new Error("bad hop");
    amounts.unshift(getAmountIn(amounts[0] ?? 0n, h.reserveIn, h.reserveOut));
  }
  return amounts;
}

/**
 * Price impact in percent: how much worse the execution price is than the pools' spot (mid)
 * price, *excluding* the 0.30% LP fee (shown separately). Works for both trade modes because it
 * compares the actual amountIn → amountOut against what the spot price would have given:
 *
 *   ideal = amountIn × Π(reserveOut / reserveIn) × 0.997^hops
 *   impact = (ideal − amountOut) / ideal
 *
 * It's computed from pool reserves, not from the slippage setting.
 */
export function priceImpactPct(
  amountIn: bigint,
  amountOut: bigint,
  hops: readonly HopReserves[],
): number {
  let ideal = amountIn * 10n ** 18n; // extra precision for the intermediate divisions
  for (const h of hops) {
    if (h.reserveIn === 0n) return 100;
    ideal = (ideal * h.reserveOut * FEE_NUMERATOR) / (h.reserveIn * FEE_DENOMINATOR);
  }
  if (ideal === 0n) return 0;
  const actual = amountOut * 10n ** 18n;
  if (actual >= ideal) return 0;
  // 1e6 = percent with 4 decimal places
  return Number(((ideal - actual) * 1_000_000n) / ideal) / 10_000;
}

/** Spot price of one whole tokenIn in tokenOut along the path (fee excluded), as a float. */
export function spotPrice(
  hops: readonly HopReserves[],
  decimalsIn: number,
  decimalsOut: number,
): number {
  let p = 1;
  for (const h of hops) p *= Number(h.reserveOut) / Number(h.reserveIn);
  return p * 10 ** (decimalsIn - decimalsOut);
}

export type ImpactTier = "low" | "medium" | "high" | "blocked";

export const IMPACT_MEDIUM_PCT = 1;
export const IMPACT_HIGH_PCT = 5;
export const IMPACT_BLOCK_PCT = 15;

/**
 * < 1%: quiet. 1–5%: amber note. 5–15%: red, needs a confirmation tick. > 15%: blocked unless
 * expert mode is on. Boundaries belong to the higher tier, except exactly 15% (still "high").
 */
export function impactTier(pct: number): ImpactTier {
  if (pct > IMPACT_BLOCK_PCT) return "blocked";
  if (pct >= IMPACT_HIGH_PCT) return "high";
  if (pct >= IMPACT_MEDIUM_PCT) return "medium";
  return "low";
}
