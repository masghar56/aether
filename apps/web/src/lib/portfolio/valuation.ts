/**
 * PURE portfolio valuation. Prices are pool-derived (USDC = $1, walked outward through the pools by
 * poolImpliedUsdPrices), never oracle prices: the UI says so. Anything without a price is shown
 * with its balance but left out of every total (and counted, so the UI can say "n unpriced").
 */
import { formatUnits } from "viem";
import { poolImpliedUsdPrices, type PoolSnapshot } from "@/lib/swap/prices";

const units = (raw: bigint, decimals: number) => Number(formatUnits(raw, decimals));

export interface HoldingInput {
  readonly symbol: string;
  /** Token address; for native, the wrapped-native address (it's priced like it). */
  readonly priceKey: string;
  readonly decimals: number;
  readonly balance: bigint;
  readonly isNative: boolean;
}

export interface PositionInput {
  readonly label: string;
  readonly pair: string;
  readonly token0: string;
  readonly token1: string;
  readonly decimals0: number;
  readonly decimals1: number;
  readonly symbol0: string;
  readonly symbol1: string;
  readonly reserve0: bigint;
  readonly reserve1: bigint;
  readonly totalSupply: bigint;
  readonly walletLp: bigint;
  readonly stakedLp: bigint;
  /** pendingReward of the pair's farm pool. */
  readonly pending: bigint;
}

export interface Holding extends HoldingInput {
  readonly price: number | undefined;
  readonly value: number | undefined;
  /** 0..1 of the portfolio total. */
  readonly share: number;
}

export interface LpPosition {
  readonly label: string;
  readonly pair: string;
  readonly symbol0: string;
  readonly symbol1: string;
  /** Underlying amounts for wallet + staked LP, raw units. */
  readonly pooled0: bigint;
  readonly pooled1: bigint;
  readonly walletLp: bigint;
  readonly stakedLp: bigint;
  readonly walletValue: number | undefined;
  readonly stakedValue: number | undefined;
  readonly value: number | undefined;
  readonly pending: bigint;
  readonly pendingValue: number | undefined;
  readonly share: number;
}

export interface Portfolio {
  readonly holdings: readonly Holding[];
  readonly positions: readonly LpPosition[];
  readonly totals: {
    readonly tokens: number;
    readonly lp: number;
    readonly rewards: number;
    readonly total: number;
  };
  /** Non-zero holdings/positions that couldn't be priced (excluded from totals). */
  readonly unpriced: number;
}

export function derivePrices(p: {
  pools: readonly PoolSnapshot[];
  decimals: ReadonlyMap<string, number>;
  usdc: string | undefined;
}): Map<string, number> {
  return p.usdc ? poolImpliedUsdPrices(p.pools, p.decimals, p.usdc) : new Map();
}

/** LP's share of the reserves: floor(lp × reserve / totalSupply), like burn(). */
export function pooledAmounts(lp: bigint, r0: bigint, r1: bigint, totalSupply: bigint) {
  if (totalSupply === 0n || lp === 0n) return { amount0: 0n, amount1: 0n };
  return { amount0: (lp * r0) / totalSupply, amount1: (lp * r1) / totalSupply };
}

export function buildPortfolio(p: {
  holdings: readonly HoldingInput[];
  positions: readonly PositionInput[];
  prices: ReadonlyMap<string, number>;
  reward: { address: string; decimals: number } | undefined;
}): Portfolio {
  const price = (a: string) => p.prices.get(a.toLowerCase());
  let unpriced = 0;

  const rawHoldings = p.holdings.map((h) => {
    const pr = price(h.priceKey);
    const value = pr !== undefined ? units(h.balance, h.decimals) * pr : undefined;
    if (value === undefined && h.balance > 0n) unpriced++;
    return { ...h, price: pr, value };
  });

  const rewardPrice = p.reward ? price(p.reward.address) : undefined;
  const lpValue = (lp: bigint, pos: PositionInput) => {
    const p0 = price(pos.token0);
    const p1 = price(pos.token1);
    if (p0 === undefined || p1 === undefined) return undefined;
    const { amount0, amount1 } = pooledAmounts(lp, pos.reserve0, pos.reserve1, pos.totalSupply);
    return units(amount0, pos.decimals0) * p0 + units(amount1, pos.decimals1) * p1;
  };
  const rawPositions = p.positions
    .filter((pos) => pos.walletLp > 0n || pos.stakedLp > 0n || pos.pending > 0n)
    .map((pos) => {
      const lp = pos.walletLp + pos.stakedLp;
      const { amount0, amount1 } = pooledAmounts(lp, pos.reserve0, pos.reserve1, pos.totalSupply);
      const walletValue = lpValue(pos.walletLp, pos);
      const stakedValue = lpValue(pos.stakedLp, pos);
      const value =
        walletValue !== undefined && stakedValue !== undefined
          ? walletValue + stakedValue
          : undefined;
      if (value === undefined && lp > 0n) unpriced++;
      const pendingValue =
        rewardPrice !== undefined && p.reward
          ? units(pos.pending, p.reward.decimals) * rewardPrice
          : undefined;
      return {
        label: pos.label,
        pair: pos.pair,
        symbol0: pos.symbol0,
        symbol1: pos.symbol1,
        pooled0: amount0,
        pooled1: amount1,
        walletLp: pos.walletLp,
        stakedLp: pos.stakedLp,
        walletValue,
        stakedValue,
        value,
        pending: pos.pending,
        pendingValue,
      };
    });

  const tokens = rawHoldings.reduce((s, h) => s + (h.value ?? 0), 0);
  const lp = rawPositions.reduce((s, x) => s + (x.value ?? 0), 0);
  const rewards = rawPositions.reduce((s, x) => s + (x.pendingValue ?? 0), 0);
  const total = tokens + lp + rewards;
  const share = (v: number | undefined) => (total > 0 && v !== undefined ? v / total : 0);
  return {
    holdings: rawHoldings
      .map((h) => ({ ...h, share: share(h.value) }))
      .sort((a, b) => (b.value ?? -1) - (a.value ?? -1)),
    positions: rawPositions
      .map((x) => ({ ...x, share: share(x.value) }))
      .sort((a, b) => (b.value ?? -1) - (a.value ?? -1)),
    totals: { tokens, lp, rewards, total },
    unpriced,
  };
}

// ─────────────────────────── allocation ───────────────────────────

export interface Slice {
  readonly label: string;
  readonly value: number;
  readonly share: number;
  /** Large enough to carry its own label (the rest go unlabelled or into "Other"). */
  readonly labelled: boolean;
}

/**
 * Bar segments by share, largest first. The top `maxLabelled` that are ≥ 4% get direct labels;
 * everything below `otherBelow` share is merged into one "Other" slice.
 */
export function allocationSlices(
  items: readonly { label: string; value: number | undefined }[],
  opts: { maxLabelled?: number; otherBelow?: number } = {},
): Slice[] {
  const maxLabelled = opts.maxLabelled ?? 4;
  const otherBelow = opts.otherBelow ?? 0.02;
  const priced = items.filter((i): i is { label: string; value: number } => (i.value ?? 0) > 0);
  const total = priced.reduce((s, i) => s + i.value, 0);
  if (total <= 0) return [];
  const sorted = [...priced].sort((a, b) => b.value - a.value);
  const big = sorted.filter((i) => i.value / total >= otherBelow);
  const small = sorted.filter((i) => i.value / total < otherBelow);
  const slices = big.map((i, idx) => ({
    label: i.label,
    value: i.value,
    share: i.value / total,
    labelled: idx < maxLabelled && i.value / total >= 0.04,
  }));
  if (small.length > 0) {
    const v = small.reduce((s, i) => s + i.value, 0);
    slices.push({ label: `Other (${small.length})`, value: v, share: v / total, labelled: false });
  }
  return slices;
}

// ─────────────────────────── multi-chain ───────────────────────────

export type ChainPortfolioResult =
  | { readonly chainId: number; readonly status: "loading" }
  | { readonly chainId: number; readonly status: "error"; readonly error: string }
  | { readonly chainId: number; readonly status: "ok"; readonly portfolio: Portfolio };

export interface MultiChainSummary {
  /** Sum over the chains that answered. */
  readonly total: number;
  readonly tokens: number;
  readonly lp: number;
  readonly rewards: number;
  readonly perChain: readonly { chainId: number; total: number | undefined; status: string }[];
  /** Chains that failed: shown as unavailable, never as $0. */
  readonly unavailable: readonly number[];
  readonly loading: readonly number[];
  /** True only when every chain answered: otherwise the total is partial and says so. */
  readonly complete: boolean;
}

export function aggregateChains(results: readonly ChainPortfolioResult[]): MultiChainSummary {
  let total = 0;
  let tokens = 0;
  let lp = 0;
  let rewards = 0;
  const unavailable: number[] = [];
  const loading: number[] = [];
  const perChain = results.map((r) => {
    if (r.status === "ok") {
      total += r.portfolio.totals.total;
      tokens += r.portfolio.totals.tokens;
      lp += r.portfolio.totals.lp;
      rewards += r.portfolio.totals.rewards;
      return { chainId: r.chainId, total: r.portfolio.totals.total, status: "ok" };
    }
    (r.status === "error" ? unavailable : loading).push(r.chainId);
    return { chainId: r.chainId, total: undefined, status: r.status };
  });
  return {
    total,
    tokens,
    lp,
    rewards,
    perChain,
    unavailable,
    loading,
    complete: unavailable.length === 0 && loading.length === 0,
  };
}
