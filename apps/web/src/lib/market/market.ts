/**
 * Market price vs pool price (phase 13). PURE: the feed reads live in read.ts.
 *
 * A market price is shown only when both tokens of a pool (or both ends of a route) have one:
 * a Chainlink feed that passed the staleness check, a $1 peg, or AETH's synthetic price. Anything
 * missing or stale means no number at all, never a wrong one.
 */
import type { SwapEvent } from "@/lib/pools/volume";

export type PriceSource = "chainlink" | "peg" | "synthetic";

export interface UsdPrice {
  readonly usd: number;
  readonly source: PriceSource;
}

/** USD prices by lowercased token address. */
export type MarketPrices = ReadonlyMap<string, UsdPrice>;

export interface MarketComparison {
  /** Pool price of base in quote (whole units). */
  readonly poolPrice: number;
  readonly marketPrice: number;
  /** pool / market − 1, in percent. Positive: base is dearer in the pool than on the market. */
  readonly deviationPct: number;
  /** How the market price is sourced: "synthetic" if either side is, else "chainlink" if either is. */
  readonly source: PriceSource;
}

export function combinedSource(a: PriceSource, b: PriceSource): PriceSource {
  if (a === "synthetic" || b === "synthetic") return "synthetic";
  if (a === "chainlink" || b === "chainlink") return "chainlink";
  return "peg";
}

interface PoolReserves {
  readonly token0: string;
  readonly token1: string;
  readonly reserve0: bigint;
  readonly reserve1: bigint;
}

const units = (v: bigint, decimals: number) => Number(v) / 10 ** decimals;

/** A pool's price of `base` against the market, or undefined without both market prices. */
export function comparePool(
  pool: PoolReserves,
  base: string,
  decimalsOf: (address: string) => number,
  prices: MarketPrices,
): MarketComparison | undefined {
  const t0 = pool.token0.toLowerCase();
  const t1 = pool.token1.toLowerCase();
  const p0 = prices.get(t0);
  const p1 = prices.get(t1);
  if (!p0 || !p1 || pool.reserve0 === 0n || pool.reserve1 === 0n) return undefined;
  const price01 = units(pool.reserve1, decimalsOf(t1)) / units(pool.reserve0, decimalsOf(t0)); // token0 in token1
  const market01 = p0.usd / p1.usd;
  const baseIs0 = base.toLowerCase() === t0;
  const poolPrice = baseIs0 ? price01 : 1 / price01;
  const marketPrice = baseIs0 ? market01 : 1 / market01;
  return {
    poolPrice,
    marketPrice,
    deviationPct: (poolPrice / marketPrice - 1) * 100,
    source: combinedSource(p0.source, p1.source),
  };
}

export interface RouteHop {
  readonly tokenIn: string;
  readonly tokenOut: string;
  readonly reserveIn: bigint;
  readonly reserveOut: bigint;
}

/**
 * The route's spot rate (tokenOut per tokenIn, before price impact and fees) against the market
 * rate usdIn / usdOut. Positive deviation: the pools pay more than the market (input dear there).
 */
export function compareRoute(
  hops: readonly RouteHop[],
  decimalsOf: (address: string) => number,
  prices: MarketPrices,
): MarketComparison | undefined {
  const first = hops[0];
  const last = hops[hops.length - 1];
  if (!first || !last) return undefined;
  const pIn = prices.get(first.tokenIn.toLowerCase());
  const pOut = prices.get(last.tokenOut.toLowerCase());
  if (!pIn || !pOut) return undefined;
  let spot = 1;
  for (const h of hops) {
    if (h.reserveIn === 0n || h.reserveOut === 0n) return undefined;
    spot *=
      units(h.reserveOut, decimalsOf(h.tokenOut.toLowerCase())) /
      units(h.reserveIn, decimalsOf(h.tokenIn.toLowerCase()));
  }
  const market = pIn.usd / pOut.usd;
  return {
    poolPrice: spot,
    marketPrice: market,
    deviationPct: (spot / market - 1) * 100,
    source: combinedSource(pIn.source, pOut.source),
  };
}

/** Unix time of the keeper's latest swap per pair (lowercased), from the shared swap scan. */
export function lastKeeperSwaps(
  swaps: readonly SwapEvent[],
  keeper: string | undefined,
): ReadonlyMap<string, number> {
  const out = new Map<string, number>();
  if (!keeper) return out;
  const k = keeper.toLowerCase();
  for (const s of swaps) {
    if (s.trader !== k) continue;
    const prev = out.get(s.pair);
    if (prev === undefined || s.time > prev) out.set(s.pair, s.time);
  }
  return out;
}

export const SOURCE_LABEL: Record<PriceSource, string> = {
  chainlink: "Chainlink",
  peg: "$1 peg",
  synthetic: "synthetic",
};

/** A price for display: "95,000", "1.00045", "0.000333333". */
export function formatPrice(x: number): string {
  if (!Number.isFinite(x) || x === 0) return "—";
  if (x >= 1000) return x.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return x.toPrecision(6).replace(/\.?0+$/, "");
}

/** Tooltip text per source. */
export const SOURCE_NOTE: Record<PriceSource, string> = {
  chainlink: "From Chainlink price feeds on this chain, rejected if older than 2 hours.",
  peg: "Stablecoins are taken as exactly $1.",
  synthetic: "AETH has no real market: its price is a fixed number in the config ($2.50).",
};
