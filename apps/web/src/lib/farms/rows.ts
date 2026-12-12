/** PURE: one display row per farm pool, from the pools snapshot + the user's farm reads. */
import { formatUnits, type Address } from "viem";
import type { Deployment } from "@/generated";
import { farmAprPct } from "@/lib/pools/apr";
import type { PoolsSnapshot } from "@/lib/pools/snapshot";
import { poolImpliedUsdPrices } from "@/lib/swap/prices";
import type { FarmUserRow } from "./actions";
import { allocShare, multiplier, userRewardPerBlock } from "./math";

export interface FarmRow {
  readonly pid: number;
  readonly pair: Address;
  readonly label: string;
  readonly sym0: string;
  readonly sym1: string;
  readonly allocPoint: bigint;
  /** 0..1 */
  readonly share: number;
  readonly multiplier: number;
  readonly totalStaked: bigint;
  readonly totalStakedUsd: number | undefined;
  /** Approximate, undefined when not computable (no stakers, no price, no block time). */
  readonly apr: number | undefined;
  readonly staked: bigint;
  readonly stakedUsd: number | undefined;
  readonly walletLp: bigint;
  readonly allowance: bigint;
  readonly pending: bigint;
  readonly rewardDebt: bigint;
  /** The user's AETH per block at current stakes. */
  readonly userRatePerBlock: bigint;
}

export type FarmSortKey = "apr" | "stake";

export function buildFarmRows(p: {
  deployment: Deployment;
  snapshot: PoolsSnapshot;
  user: readonly FarmUserRow[] | undefined;
}): FarmRow[] {
  const { deployment: d, snapshot: s } = p;
  const tokens = new Map(d.tokens.map((t) => [t.address.toLowerCase(), t]));
  const decimals = new Map(d.tokens.map((t) => [t.address.toLowerCase(), t.decimals]));
  const usdc = d.tokens.find((t) => t.symbol === "USDC");
  const prices = usdc
    ? poolImpliedUsdPrices(s.rows, decimals, usdc.address)
    : new Map<string, number>();
  const reward = d.tokens.find((t) => t.role === "reward");
  const rewardPrice = reward ? prices.get(reward.address.toLowerCase()) : undefined;
  const allocs = s.rows.map((r) => r.allocPoint);

  return s.rows.map((r) => {
    const t0 = tokens.get(r.token0.toLowerCase());
    const t1 = tokens.get(r.token1.toLowerCase());
    const p0 = prices.get(r.token0.toLowerCase());
    const p1 = prices.get(r.token1.toLowerCase());
    const tvl =
      p0 !== undefined && p1 !== undefined && t0 && t1
        ? Number(formatUnits(r.reserve0, t0.decimals)) * p0 +
          Number(formatUnits(r.reserve1, t1.decimals)) * p1
        : undefined;
    const lpUsd = (lp: bigint) =>
      tvl !== undefined && r.totalSupply > 0n
        ? (tvl * Number(lp)) / Number(r.totalSupply)
        : undefined;
    const u = p.user?.find((x) => x.pid === r.pid);
    const staked = u?.staked ?? 0n;
    const totalStakedUsd = lpUsd(r.totalStaked);
    const blockTimeMs = d.params.rewardBlockTimeMs;
    return {
      pid: r.pid,
      pair: r.address,
      label: r.label,
      sym0: t0?.symbol ?? "?",
      sym1: t1?.symbol ?? "?",
      allocPoint: r.allocPoint,
      share: allocShare(r.allocPoint, s.totalAllocPoint),
      multiplier: multiplier(r.allocPoint, allocs),
      totalStaked: r.totalStaked,
      totalStakedUsd,
      apr:
        blockTimeMs !== undefined
          ? farmAprPct({
              rewardPerBlock: s.rewardPerBlock,
              rewardDecimals: reward?.decimals ?? 18,
              allocPoint: r.allocPoint,
              totalAllocPoint: s.totalAllocPoint,
              blockTimeMs,
              rewardPriceUsd: rewardPrice,
              stakedTvlUsd: totalStakedUsd ?? 0,
            })
          : undefined,
      staked,
      stakedUsd: lpUsd(staked),
      walletLp: u?.walletLp ?? 0n,
      allowance: u?.allowance ?? 0n,
      pending: u?.pending ?? 0n,
      rewardDebt: u?.rewardDebt ?? 0n,
      userRatePerBlock: userRewardPerBlock({
        rewardPerBlock: s.rewardPerBlock,
        allocPoint: r.allocPoint,
        totalAllocPoint: s.totalAllocPoint,
        userAmount: staked,
        totalStaked: r.totalStaked,
      }),
    };
  });
}

/** Sorted copy, descending; rows without a value (no APR / no stake) last, by pid. */
export function sortFarmRows(rows: readonly FarmRow[], key: FarmSortKey): FarmRow[] {
  const val = (r: FarmRow): number | undefined =>
    key === "apr" ? r.apr : r.staked > 0n ? (r.stakedUsd ?? Number(r.staked) / 1e18) : undefined;
  return [...rows].sort((a, b) => {
    const va = val(a);
    const vb = val(b);
    if (va === undefined && vb === undefined) return a.pid - b.pid;
    if (va === undefined) return 1;
    if (vb === undefined) return -1;
    return vb - va || a.pid - b.pid;
  });
}
