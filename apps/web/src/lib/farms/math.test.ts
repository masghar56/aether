import { describe, expect, it } from "vitest";
import { parseUnits } from "viem";
import { farmAprPct } from "@/lib/pools/apr";
import {
  allocShare,
  farmAmount,
  farmRunway,
  formatMultiplier,
  formatRunway,
  multiplier,
  observePending,
  pendingEpoch,
  shownPending,
  userRewardPerBlock,
  type PendingTicker,
} from "./math";

const E18 = 10n ** 18n;

describe("APR math", () => {
  it("annualises the pool's share of emission over the staked TVL", () => {
    // 1 AETH/block, pool has 1/4 of alloc, 12 s blocks → 2 628 000 blocks/yr → 657 000 AETH/yr.
    // AETH at $1, $657 000 staked → 100%.
    const apr = farmAprPct({
      rewardPerBlock: E18,
      rewardDecimals: 18,
      allocPoint: 100n,
      totalAllocPoint: 400n,
      blockTimeMs: 12_000,
      rewardPriceUsd: 1,
      stakedTvlUsd: 657_000,
    });
    expect(apr).toBeCloseTo(100, 6);
  });

  it("is undefined with nothing staked, no price, or an inactive pool", () => {
    const base = {
      rewardPerBlock: E18,
      rewardDecimals: 18,
      allocPoint: 1n,
      totalAllocPoint: 1n,
      blockTimeMs: 2000,
      rewardPriceUsd: 1,
      stakedTvlUsd: 1000,
    };
    expect(farmAprPct({ ...base, stakedTvlUsd: 0 })).toBeUndefined();
    expect(farmAprPct({ ...base, rewardPriceUsd: undefined })).toBeUndefined();
    expect(farmAprPct({ ...base, allocPoint: 0n })).toBeUndefined();
  });

  it("shares and multipliers are relative to the farm's pools", () => {
    expect(allocShare(100n, 400n)).toBe(0.25);
    expect(allocShare(1n, 0n)).toBe(0);
    const all = [100n, 200n, 50n, 0n];
    expect(multiplier(50n, all)).toBe(1);
    expect(multiplier(200n, all)).toBe(4);
    expect(multiplier(0n, all)).toBe(0);
    expect(formatMultiplier(4)).toBe("4x");
    expect(formatMultiplier(1.5)).toBe("1.5x");
  });

  it("mirrors MasterFarm's per-user accrual (floored)", () => {
    // pool reward = 3e18 × 1/3 = 1e18; user holds 1/4 of the stake → 0.25e18 per block
    expect(
      userRewardPerBlock({
        rewardPerBlock: 3n * E18,
        allocPoint: 1n,
        totalAllocPoint: 3n,
        userAmount: 25n,
        totalStaked: 100n,
      }),
    ).toBe(E18 / 4n);
    expect(
      userRewardPerBlock({
        rewardPerBlock: E18,
        allocPoint: 1n,
        totalAllocPoint: 1n,
        userAmount: 0n,
        totalStaked: 0n,
      }),
    ).toBe(0n);
  });
});

describe("pending-reward interpolation", () => {
  const read = (pending: bigint, atMs: number, epoch = pendingEpoch(10n, 0n)) => ({
    epoch,
    pending,
    atMs,
    ratePerBlock: 1000n,
    blockTimeMs: 1000,
  });

  it("moves smoothly between reads and stops one block ahead", () => {
    const t = observePending(undefined, read(5000n, 0));
    expect(shownPending(t, 0)).toBe(5000n);
    expect(shownPending(t, 250)).toBe(5250n);
    expect(shownPending(t, 1000)).toBe(6000n);
    // a stalled chain: capped at one block's worth
    expect(shownPending(t, 60_000)).toBe(6000n);
  });

  it("never goes backwards, even when a read comes in below what was shown", () => {
    let t: PendingTicker | undefined;
    let last = 0n;
    let now = 0;
    // Reads arrive late, early, stalled, and once lower than the interpolation overshot to.
    const reads: [bigint, number][] = [
      [1000n, 0],
      [1900n, 1500], // shown would be 2000 at 1500: the read is lower
      [2000n, 1600],
      [2000n, 5000], // stalled chain
      [3100n, 5200],
    ];
    for (const [pending, at] of reads) {
      for (; now <= at; now += 50) {
        if (t) {
          const v = shownPending(t, now);
          expect(v, `t=${now}`).toBeGreaterThanOrEqual(last);
          last = v;
        }
      }
      t = observePending(t, read(pending, at));
      const v = shownPending(t, at);
      expect(v, `after read at ${at}`).toBeGreaterThanOrEqual(last);
      last = v;
    }
    for (let i = 0; i < 100; i++) {
      const v = shownPending(t as PendingTicker, now + i * 37);
      expect(v).toBeGreaterThanOrEqual(last);
      last = v;
    }
  });

  it("restarts from the read when the user's own position changed (harvest)", () => {
    const before = observePending(undefined, read(9000n, 0, pendingEpoch(10n, 0n)));
    expect(shownPending(before, 900)).toBe(9900n);
    const after = observePending(before, read(0n, 1000, pendingEpoch(10n, 9000n)));
    expect(shownPending(after, 1000)).toBe(0n);
  });
});

describe("runway", () => {
  it("days = balance / rewardPerBlock × block time", () => {
    // 600 000 AETH at 2.7777 AETH per 12 s block ≈ 30 days
    const r = farmRunway({
      balance: 600_000n * E18,
      rewardPerBlock: 2_777_777_777_777_777_777n,
      blockTimeMs: 12_000,
    });
    expect(r.level).toBe("ok");
    expect(r.blocks).toBe(216_000n);
    expect(r.days).toBeCloseTo(30, 6);
    expect(formatRunway(r)).toBe("about 30 days");
  });

  it("flags low (< 7 days) and empty (< one block) farms", () => {
    const low = farmRunway({ balance: 1000n * E18, rewardPerBlock: E18, blockTimeMs: 12_000 });
    expect(low.level).toBe("low"); // 1000 blocks × 12 s ≈ 3.3 h
    expect(formatRunway(low)).toBe("about 3 h");
    const empty = farmRunway({ balance: E18 / 2n, rewardPerBlock: E18, blockTimeMs: 12_000 });
    expect(empty.level).toBe("empty");
    expect(formatRunway(empty)).toBe("out of rewards");
    expect(farmRunway({ balance: 1n, rewardPerBlock: 0n, blockTimeMs: 1 }).level).toBe("unknown");
  });
});

describe("stake amounts", () => {
  it("MAX is the exact balance, never a re-parsed display value", () => {
    const balance = 123_456_789_012_345_678_901n; // 123.456789012345678901 LP
    expect(farmAmount({ input: "123.45", isMax: true, balance })).toBe(balance);
  });

  it("parses typed input and rejects garbage or too many decimals", () => {
    expect(farmAmount({ input: "1.5", isMax: false, balance: 0n })).toBe(parseUnits("1.5", 18));
    expect(farmAmount({ input: "", isMax: false, balance: 0n })).toBe(0n);
    expect(farmAmount({ input: "abc", isMax: false, balance: 0n })).toBeUndefined();
    expect(farmAmount({ input: ".", isMax: false, balance: 0n })).toBeUndefined();
    expect(farmAmount({ input: `0.${"1".repeat(19)}`, isMax: false, balance: 0n })).toBeUndefined();
  });
});
