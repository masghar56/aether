/** Farm reward APR from emission parameters. Every input is an assumption, stated in the UI. */

export const SECONDS_PER_YEAR = 365 * 24 * 60 * 60;

export function blocksPerYear(blockTimeMs: number): number {
  return (SECONDS_PER_YEAR * 1000) / blockTimeMs;
}

/**
 * Yearly AETH paid to one pool, valued in USD, over the USD value of LP staked in it.
 * Returns undefined when nothing is staked (the APR would be infinite: the first staker takes
 * the whole emission) or inputs are missing.
 */
export function farmAprPct(p: {
  rewardPerBlock: bigint;
  rewardDecimals: number;
  allocPoint: bigint;
  totalAllocPoint: bigint;
  blockTimeMs: number;
  rewardPriceUsd: number | undefined;
  stakedTvlUsd: number;
}): number | undefined {
  if (p.totalAllocPoint === 0n || p.allocPoint === 0n || p.rewardPriceUsd === undefined)
    return undefined;
  if (!(p.stakedTvlUsd > 0)) return undefined;
  const perBlock = Number(p.rewardPerBlock) / 10 ** p.rewardDecimals;
  const share = Number(p.allocPoint) / Number(p.totalAllocPoint);
  const yearlyUsd = perBlock * share * blocksPerYear(p.blockTimeMs) * p.rewardPriceUsd;
  return (yearlyUsd / p.stakedTvlUsd) * 100;
}

/** How long the farm's pre-funded balance lasts at the current emission, in days. */
export function fundedDays(p: {
  balance: bigint;
  rewardPerBlock: bigint;
  blockTimeMs: number;
}): number | undefined {
  if (p.rewardPerBlock === 0n) return undefined;
  const blocks = Number(p.balance / p.rewardPerBlock);
  return (blocks * p.blockTimeMs) / 86_400_000;
}

/** Trading-fee APR from 24h fees, only when there's a full day of history to annualise. */
export function feeAprPct(p: {
  fees24hUsd: number;
  tvlUsd: number;
  coverageSec: number;
}): number | undefined {
  if (p.coverageSec < 86_400 || !(p.tvlUsd > 0)) return undefined;
  return ((p.fees24hUsd * 365) / p.tvlUsd) * 100;
}
