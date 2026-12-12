/**
 * PURE farm math: shares, multipliers, the user's emission rate, the live pending-reward ticker,
 * funding runway, MAX stake. MasterFarm semantics are mirrored from contracts/farm/MasterFarm.sol.
 */
import { parseUnits } from "viem";

/** MasterFarm.ACC_PRECISION. */
export const ACC_PRECISION = 10n ** 12n;

/** A pool's share of the emission, 0..1. */
export function allocShare(allocPoint: bigint, totalAllocPoint: bigint): number {
  if (totalAllocPoint === 0n) return 0;
  return Number((allocPoint * 1_000_000n) / totalAllocPoint) / 1_000_000;
}

/**
 * "2x"-style multiplier: allocPoint relative to the smallest non-zero allocPoint among the
 * farm's pools (the base pool is 1x). 0 for an inactive pool.
 */
export function multiplier(allocPoint: bigint, all: readonly bigint[]): number {
  const base = all
    .filter((a) => a > 0n)
    .reduce<bigint | undefined>((min, a) => (min === undefined || a < min ? a : min), undefined);
  if (base === undefined || allocPoint === 0n) return 0;
  return Number((allocPoint * 100n) / base) / 100;
}

export function formatMultiplier(m: number): string {
  return `${Number.isInteger(m) ? m : m.toFixed(m < 10 ? 2 : 1).replace(/0+$/, "")}x`;
}

/**
 * AETH accrued by `userAmount` per block, the way MasterFarm computes it: the pool's reward
 * per block (rewardPerBlock × alloc / totalAlloc, floored) spread over totalStaked through
 * accRewardPerShare (× 1e12, floored). Real per-block deltas can be off by one unit from this.
 */
export function userRewardPerBlock(p: {
  rewardPerBlock: bigint;
  allocPoint: bigint;
  totalAllocPoint: bigint;
  userAmount: bigint;
  totalStaked: bigint;
}): bigint {
  if (p.totalAllocPoint === 0n || p.totalStaked === 0n || p.userAmount === 0n) return 0n;
  const poolReward = (p.rewardPerBlock * p.allocPoint) / p.totalAllocPoint;
  const accPerShare = (poolReward * ACC_PRECISION) / p.totalStaked;
  return (p.userAmount * accPerShare) / ACC_PRECISION;
}

// ─────────────────────────── live pending ticker ───────────────────────────

/**
 * Interpolates pendingReward between block reads so the number moves smoothly.
 *
 *   - Between reads it grows at `ratePerBlock / blockTimeMs`, but never more than one block's
 *     worth past the last read: if blocks stall (a local node mines only on transactions) the
 *     number stops instead of running away.
 *   - It never goes backwards. A read lower than what's shown (we overshot) holds the shown
 *     value until the chain catches up.
 *   - Except across an `epoch` change: the user's stake/rewardDebt changed (stake, unstake,
 *     harvest), so pending really did drop and the ticker restarts from the read.
 */
export interface PendingTicker {
  readonly epoch: string;
  /** Last on-chain pendingReward. */
  readonly base: bigint;
  readonly baseAtMs: number;
  readonly ratePerBlock: bigint;
  readonly blockTimeMs: number;
  /** Highest value displayed so far in this epoch (the monotonic floor). */
  readonly floor: bigint;
}

export function observePending(
  prev: PendingTicker | undefined,
  read: {
    epoch: string;
    pending: bigint;
    atMs: number;
    ratePerBlock: bigint;
    blockTimeMs: number;
  },
): PendingTicker {
  const sameEpoch = prev !== undefined && prev.epoch === read.epoch;
  const floor = sameEpoch ? maxBig(shownPending(prev, read.atMs), read.pending) : read.pending;
  return {
    epoch: read.epoch,
    base: read.pending,
    baseAtMs: read.atMs,
    ratePerBlock: read.ratePerBlock,
    blockTimeMs: Math.max(1, read.blockTimeMs),
    floor,
  };
}

/** The value to display at `nowMs`. */
export function shownPending(t: PendingTicker, nowMs: number): bigint {
  const elapsed = BigInt(Math.max(0, Math.floor(nowMs - t.baseAtMs)));
  const step = (t.ratePerBlock * elapsed) / BigInt(Math.round(t.blockTimeMs));
  const est = t.base + minBig(step, t.ratePerBlock);
  return maxBig(est, t.floor);
}

/** Identifies the user's position state: changes on every stake/unstake/harvest. */
export function pendingEpoch(amount: bigint, rewardDebt: bigint): string {
  return `${amount}:${rewardDebt}`;
}

const maxBig = (a: bigint, b: bigint) => (a > b ? a : b);
const minBig = (a: bigint, b: bigint) => (a < b ? a : b);

// ─────────────────────────── funding runway ───────────────────────────

export const LOW_RUNWAY_DAYS = 7;

export type RunwayLevel = "ok" | "low" | "empty" | "unknown";

export interface Runway {
  readonly level: RunwayLevel;
  /** Blocks of emission the balance covers at the current rate. */
  readonly blocks: bigint | undefined;
  readonly days: number | undefined;
}

/**
 * How long the farm's AETH balance lasts at `rewardPerBlock`. Upper bound: part of the balance
 * is already owed to stakers as unharvested rewards. Empty = less than one block's emission.
 */
export function farmRunway(p: {
  balance: bigint;
  rewardPerBlock: bigint;
  blockTimeMs: number | undefined;
  lowDays?: number;
}): Runway {
  if (p.rewardPerBlock === 0n) return { level: "unknown", blocks: undefined, days: undefined };
  const blocks = p.balance / p.rewardPerBlock;
  const days =
    p.blockTimeMs !== undefined ? (Number(blocks) * p.blockTimeMs) / 86_400_000 : undefined;
  if (blocks === 0n) return { level: "empty", blocks, days };
  if (days !== undefined && days < (p.lowDays ?? LOW_RUNWAY_DAYS))
    return { level: "low", blocks, days };
  return { level: days === undefined ? "unknown" : "ok", blocks, days };
}

export function formatRunway(r: Runway): string {
  if (r.level === "empty") return "out of rewards";
  if (r.days === undefined) return r.blocks !== undefined ? `${r.blocks} blocks` : "unknown";
  if (r.days < 1) return `about ${Math.max(1, Math.round(r.days * 24))} h`;
  return `about ${Math.floor(r.days).toLocaleString("en-US")} days`;
}

// ─────────────────────────── amounts ───────────────────────────

/**
 * The LP amount to stake or unstake. MAX is the exact balance (`isMax`), never a re-parse of the
 * formatted number, which could round and leave dust or exceed the balance.
 * Returns undefined for input that isn't a valid amount.
 */
export function farmAmount(p: {
  input: string;
  isMax: boolean;
  balance: bigint;
  decimals?: number;
}): bigint | undefined {
  if (p.isMax) return p.balance;
  const s = p.input.trim();
  if (!s) return 0n;
  if (!/^\d*\.?\d*$/.test(s) || s === ".") return undefined;
  const dec = p.decimals ?? 18;
  const frac = s.split(".")[1];
  if (frac !== undefined && frac.length > dec) return undefined;
  return parseUnits(s, dec);
}
