import { describe, expect, it } from "vitest";
import { blocksPerYear, farmAprPct, feeAprPct, fundedDays } from "./apr";

const E18 = 10n ** 18n;

describe("farm APR", () => {
  // 2.777… AETH/block at 12 s = 20 000 AETH/day; pool has 40 of 160 alloc points → 5 000/day.
  const base = {
    rewardPerBlock: 2_777_777_777_777_777_777n,
    rewardDecimals: 18,
    allocPoint: 40n,
    totalAllocPoint: 160n,
    blockTimeMs: 12_000,
    rewardPriceUsd: 2.5,
  };
  it("annualises the pool's share of emissions over staked TVL", () => {
    // 5 000 AETH/day × 365 × $2.50 = $4.5625M per year over $1M staked = 456.25%
    expect(farmAprPct({ ...base, stakedTvlUsd: 1_000_000 })).toBeCloseTo(456.25, 1);
  });
  it("scales with the block-time assumption (2 s blocks emit 6× as often)", () => {
    expect(blocksPerYear(2_000) / blocksPerYear(12_000)).toBeCloseTo(6, 10);
  });
  it("is undefined, not infinite, when nothing is staked or there's no reward price", () => {
    expect(farmAprPct({ ...base, stakedTvlUsd: 0 })).toBeUndefined();
    expect(farmAprPct({ ...base, stakedTvlUsd: 1, rewardPriceUsd: undefined })).toBeUndefined();
    expect(farmAprPct({ ...base, stakedTvlUsd: 1, allocPoint: 0n })).toBeUndefined();
  });
  it("reports how long the pre-funded budget lasts", () => {
    // 600k AETH at 20k/day = 30 days
    expect(
      fundedDays({
        balance: 600_000n * E18,
        rewardPerBlock: base.rewardPerBlock,
        blockTimeMs: 12_000,
      }),
    ).toBeCloseTo(30, 1);
  });
});

describe("fee APR", () => {
  it("only annualises a full day of history", () => {
    expect(feeAprPct({ fees24hUsd: 100, tvlUsd: 365_000, coverageSec: 86_400 })).toBeCloseTo(
      10,
      10,
    );
    expect(feeAprPct({ fees24hUsd: 100, tvlUsd: 365_000, coverageSec: 2_220 })).toBeUndefined();
  });
});
