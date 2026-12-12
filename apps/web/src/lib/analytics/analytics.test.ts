import { describe, expect, it } from "vitest";
import type { SwapEvent, SyncEvent } from "@/lib/pools/volume";
import {
  chooseBucketSec,
  decodeSwapRow,
  describeSeries,
  protocolStats,
  recentSwapRows,
  topBy,
  tvlSeries,
  volumeSeries,
  type FeedPair,
} from "./analytics";

const USDC = "0x00000000000000000000000000000000000000c1";
const USDT = "0x00000000000000000000000000000000000000c2";
const PAIR = "0x00000000000000000000000000000000000000aa";
const E6 = 10n ** 6n;
const pair: FeedPair = {
  address: PAIR,
  token0: USDC,
  token1: USDT,
  decimals0: 6,
  decimals1: 6,
  label: "USDC/USDT",
  symbol0: "USDC",
  symbol1: "USDT",
};
const prices = new Map([
  [USDC, 1],
  [USDT, 1],
]);
const swap = (time: number, usdcIn: bigint, o: Partial<SwapEvent> = {}): SwapEvent => ({
  pair: PAIR,
  block: time,
  time,
  amount0In: usdcIn,
  amount1In: 0n,
  amount0Out: 0n,
  amount1Out: (usdcIn * 997n) / 1000n,
  ...o,
});

describe("protocol stats with honest windows", () => {
  it("covers only the minutes of history that exist, never scaling up", () => {
    const start = 1_000_000;
    const now = start + 37 * 60;
    const s = protocolStats({
      swaps: [
        swap(start + 60, 100n * E6, { tx: "0x1", trader: "0xa" }),
        swap(start + 120, 50n * E6, { tx: "0x2", trader: "0xb" }),
        swap(start + 120, 50n * E6, { tx: "0x2", trader: "0xb", logIndex: 1 }), // 2nd hop
      ],
      pairs: [pair],
      prices,
      now,
      historyStart: start,
      tvlUsd: 2_000_000,
    });
    expect(s.volume24hUsd).toBe(200);
    expect(s.fees24hUsd).toBeCloseTo(0.6);
    expect(s.trades24h).toBe(2); // the multi-hop tx counts once
    expect(s.traders24h).toBe(2);
    expect(s.coverage).toEqual({ full: false, label: "last 37 min of data" });
  });

  it("traders are unknown (not 0) when no sender could be read", () => {
    const s = protocolStats({
      swaps: [swap(10, E6)],
      pairs: [pair],
      prices,
      now: 100,
      historyStart: 0,
      tvlUsd: undefined,
    });
    expect(s.traders24h).toBeUndefined();
    expect(s.coverage.full).toBe(false);
  });
});

describe("series", () => {
  it("picks buckets to fit the span", () => {
    expect(chooseBucketSec(30 * 60)).toBe(60);
    expect(chooseBucketSec(10 * 3600)).toBe(300);
    expect(chooseBucketSec(30 * 86_400)).toBe(4 * 3600);
  });

  it("volume buckets include scanned-but-empty buckets as zeros", () => {
    const { points, bucketSec } = volumeSeries({
      swaps: [swap(60, 10n * E6), swap(250, 5n * E6)],
      pairs: [pair],
      prices,
      historyStart: 0,
      now: 299,
    });
    expect(bucketSec).toBe(60);
    expect(points.map((p) => p.value)).toEqual([0, 10, 0, 0, 5]);
  });

  it("TVL replays Sync reserves, one point per bucket with an event", () => {
    const syncs: SyncEvent[] = [
      { pair: PAIR, block: 1, time: 10, reserve0: 100n * E6, reserve1: 100n * E6 },
      { pair: PAIR, block: 2, time: 20, reserve0: 150n * E6, reserve1: 150n * E6 },
      { pair: PAIR, block: 3, time: 200, reserve0: 120n * E6, reserve1: 130n * E6 },
    ];
    expect(tvlSeries({ syncs, pairs: [pair], prices, bucketSec: 60 })).toEqual([
      { time: 0, value: 300 }, // last value in the first bucket
      { time: 180, value: 250 },
    ]);
  });

  it("captions say how little data there is", () => {
    expect(describeSeries([], 0, 60)).toEqual({ caption: "No data yet", sparse: true });
    const four = [1, 2, 3, 4].map((i) => ({ time: i * 60, value: i }));
    expect(describeSeries(four, 37 * 60, 60)).toEqual({
      caption: "4 points over 37 min (1 min buckets)",
      sparse: true,
    });
    const one = describeSeries([{ time: 0, value: 1 }], 30, 60);
    expect(one.caption).toBe("1 point over 30 s (1 min buckets)");
  });
});

describe("swap feed", () => {
  it("decodes a Swap event into in/out rows for either direction", () => {
    const a = decodeSwapRow(swap(5, 100n * E6, { tx: "0xt", trader: "0xme" }), pair);
    expect(a).toMatchObject({
      symbolIn: "USDC",
      amountIn: 100n * E6,
      symbolOut: "USDT",
      amountOut: 99_700_000n,
      trader: "0xme",
      tx: "0xt",
      pairLabel: "USDC/USDT",
    });
    const b = decodeSwapRow(
      { ...swap(5, 0n), amount1In: 7n * E6, amount0Out: 6n * E6, amount1Out: 0n },
      pair,
    );
    expect(b).toMatchObject({ symbolIn: "USDT", amountIn: 7n * E6, symbolOut: "USDC" });
  });

  it("lists the latest swaps first and skips unknown pairs", () => {
    const rows = recentSwapRows(
      [swap(1, E6), swap(3, E6), swap(2, E6), { ...swap(9, E6), pair: "0xother" }],
      [pair],
      2,
    );
    expect(rows.map((r) => r.block)).toEqual([3, 2]);
  });

  it("top pools sort descending with unpriced last", () => {
    expect(
      topBy(
        [
          { n: "a", v: 1 },
          { n: "b", v: undefined },
          { n: "c", v: 5 },
        ],
        (r) => r.v,
      ).map((r) => r.n),
    ).toEqual(["c", "a", "b"]);
  });
});
