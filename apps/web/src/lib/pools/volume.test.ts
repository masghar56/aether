import { describe, expect, it } from "vitest";
import {
  aggregateActivity,
  coverageLabel,
  sparklineSeries,
  type PairMeta,
  type SwapEvent,
  type SyncEvent,
} from "./volume";

const E6 = 10n ** 6n;
const E18 = 10n ** 18n;
// USDC (token0, 6 dec) / WETH (token1, 18 dec)
const PAIR: PairMeta = {
  address: "0xpair",
  token0: "0xusdc",
  token1: "0xweth",
  decimals0: 6,
  decimals1: 18,
};
const OTHER: PairMeta = {
  address: "0xother",
  token0: "0xaaa",
  token1: "0xbbb",
  decimals0: 18,
  decimals1: 18,
};
const prices = new Map([
  ["0xusdc", 1],
  ["0xweth", 3000],
]);
const NOW = 1_800_000_000;

const swap = (time: number, patch: Partial<SwapEvent>): SwapEvent => ({
  pair: "0xpair",
  block: time,
  time,
  amount0In: 0n,
  amount1In: 0n,
  amount0Out: 0n,
  amount1Out: 0n,
  ...patch,
});

// Fixture: two swaps inside 24h, one older than 24h, one on another pair.
const LOGS: SwapEvent[] = [
  swap(NOW - 100, { amount0In: 300n * E6, amount1Out: E18 / 10n }), // $300 in as USDC
  swap(NOW - 3600, { amount1In: E18 / 100n, amount0Out: 29n * E6 }), // 0.01 WETH in = $30
  swap(NOW - 90_000, { amount0In: 1_000n * E6 }), // > 24h ago: excluded
  { ...swap(NOW - 50, { amount0In: E18 }), pair: "0xother" }, // unpriced pair
];

describe("volume aggregation from Swap logs", () => {
  it("sums the USD value of inputs over the last 24h, fees = 0.30%", () => {
    const a = aggregateActivity(LOGS, [PAIR], prices, NOW, NOW - 10 * 86_400).get("0xpair");
    expect(a?.swaps24h).toBe(2);
    expect(a?.volume24hUsd).toBeCloseTo(330, 9);
    expect(a?.fees24hUsd).toBeCloseTo(0.99, 9);
    expect(a?.coverageSec).toBe(86_400);
  });
  it("flags swaps it can't price instead of counting them as $0 silently", () => {
    const a = aggregateActivity(LOGS, [OTHER], prices, NOW, NOW - 10 * 86_400).get("0xother");
    expect(a).toMatchObject({ swaps24h: 1, volume24hUsd: 0, unpriced: true });
  });
  it("reports the real coverage when history is younger than a day", () => {
    const a = aggregateActivity(LOGS, [PAIR], prices, NOW, NOW - 37 * 60).get("0xpair");
    expect(a?.coverageSec).toBe(37 * 60);
  });
});

describe("sparse-history labelling", () => {
  it.each([
    [86_400, true, "24h"],
    [200_000, true, "24h"],
    [37 * 60, false, "last 37 min of data"],
    [45, false, "last 45 s of data"],
    [5 * 3600, false, "last 5 h of data"],
    [5.5 * 3600, false, "last 5.5 h of data"],
  ])("%ss → %s", (sec, full, label) => {
    expect(coverageLabel(sec)).toEqual({ full, label });
  });
});

describe("sparkline", () => {
  const sync = (block: number, r0: bigint, r1: bigint): SyncEvent => ({
    pair: "0xpair",
    block,
    time: block,
    reserve0: r0,
    reserve1: r1,
  });
  it("draws what exists: none, one point, or a thinned series ending at the latest", () => {
    expect(sparklineSeries([], PAIR)).toEqual([]);
    expect(sparklineSeries([sync(1, 3000n * E6, E18)], PAIR)).toEqual([1 / 3000]);
    const many = Array.from({ length: 100 }, (_, i) => sync(i, 3000n * E6, BigInt(i + 1) * E18));
    const s = sparklineSeries(many, PAIR, 10);
    expect(s).toHaveLength(10);
    expect(s[s.length - 1]).toBeCloseTo(100 / 3000, 12);
  });
});
