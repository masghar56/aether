import type { Address } from "viem";
import { sameAddress } from "./tokens";

export type TradeMode = "exactIn" | "exactOut";

/**
 * Candidate router paths, in preference order (shorter first): direct, then one hop via each
 * intermediate (WETH, USDC, AETH). Intermediates equal to either end are skipped; duplicates
 * removed. Pools that don't exist simply fail to quote.
 */
export function candidatePaths(
  tokenIn: Address,
  tokenOut: Address,
  intermediates: readonly Address[],
): Address[][] {
  if (sameAddress(tokenIn, tokenOut)) return [];
  const paths: Address[][] = [[tokenIn, tokenOut]];
  const seen = new Set<string>();
  for (const mid of intermediates) {
    const key = mid.toLowerCase();
    if (seen.has(key) || sameAddress(mid, tokenIn) || sameAddress(mid, tokenOut)) continue;
    seen.add(key);
    paths.push([tokenIn, mid, tokenOut]);
  }
  return paths;
}

export interface PathQuote {
  readonly path: readonly Address[];
  /** Router amounts along the path: amounts[0] = in, amounts[last] = out. */
  readonly amounts: readonly bigint[];
}

const last = (xs: readonly bigint[]) => xs[xs.length - 1] ?? 0n;
const first = (xs: readonly bigint[]) => xs[0] ?? 0n;

/**
 * Best quote: exact-in maximises the output, exact-out minimises the input. A tie goes to the
 * earlier candidate (shorter path: fewer hops, less gas). Zero outputs never win.
 */
export function pickBestQuote(
  quotes: readonly (PathQuote | undefined)[],
  mode: TradeMode,
): PathQuote | undefined {
  let best: PathQuote | undefined;
  for (const q of quotes) {
    if (!q || q.amounts.length < 2 || last(q.amounts) === 0n || first(q.amounts) === 0n) continue;
    if (!best) {
      best = q;
      continue;
    }
    const better =
      mode === "exactIn"
        ? last(q.amounts) > last(best.amounts)
        : first(q.amounts) < first(best.amounts);
    if (better) best = q;
  }
  return best;
}
