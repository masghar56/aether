import { describe, expect, it } from "vitest";
import type { SwapEvent } from "@/lib/pools/volume";
import {
  combinedSource,
  comparePool,
  compareRoute,
  lastKeeperSwaps,
  type MarketPrices,
} from "./market";

const USDC = "0x00000000000000000000000000000000000000a1";
const WBTC = "0x00000000000000000000000000000000000000b2";
const AETH = "0x00000000000000000000000000000000000000c3";
const DEC: Record<string, number> = { [USDC]: 6, [WBTC]: 8, [AETH]: 18 };
const decimalsOf = (a: string) => DEC[a.toLowerCase()] ?? 18;

const PRICES: MarketPrices = new Map([
  [USDC, { usd: 1, source: "peg" as const }],
  [WBTC, { usd: 50_000, source: "chainlink" as const }],
  [AETH, { usd: 2.5, source: "synthetic" as const }],
]);

describe("comparePool", () => {
  it("prices the base in the quote, in the label's orientation, with the deviation", () => {
    // token0 = USDC, token1 = WBTC: 1,000,000 USDC / 19.8 WBTC → 50,505 USDC per WBTC.
    const pool = {
      token0: USDC,
      token1: WBTC,
      reserve0: 1_000_000n * 10n ** 6n,
      reserve1: 1_980_000_000n,
    };
    const c = comparePool(pool, WBTC, decimalsOf, PRICES);
    expect(c?.poolPrice).toBeCloseTo(50_505.05, 1);
    expect(c?.marketPrice).toBeCloseTo(50_000, 6);
    expect(c?.deviationPct).toBeCloseTo(1.0101, 3);
    expect(c?.source).toBe("chainlink");
  });

  it("shows nothing when either side has no market price (missing or stale feed)", () => {
    const pool = { token0: USDC, token1: WBTC, reserve0: 10n ** 12n, reserve1: 2n * 10n ** 9n };
    const noBtc: MarketPrices = new Map([[USDC, { usd: 1, source: "peg" as const }]]);
    expect(comparePool(pool, WBTC, decimalsOf, noBtc)).toBeUndefined();
  });

  it("labels any pool with AETH synthetic", () => {
    const pool = { token0: USDC, token1: AETH, reserve0: 10n ** 12n, reserve1: 4n * 10n ** 23n };
    expect(comparePool(pool, AETH, decimalsOf, PRICES)?.source).toBe("synthetic");
  });
});

describe("compareRoute", () => {
  it("multiplies the hops' spot rates and compares with usdIn / usdOut", () => {
    // WBTC → USDC at 49,000 spot vs 50,000 market: −2%.
    const c = compareRoute(
      [{ tokenIn: WBTC, tokenOut: USDC, reserveIn: 10n ** 8n, reserveOut: 49_000n * 10n ** 6n }],
      decimalsOf,
      PRICES,
    );
    expect(c?.deviationPct).toBeCloseTo(-2, 6);
  });
});

describe("lastKeeperSwaps", () => {
  const swap = (pair: string, time: number, trader?: string): SwapEvent => ({
    pair,
    block: time,
    time,
    amount0In: 1n,
    amount1In: 0n,
    amount0Out: 0n,
    amount1Out: 1n,
    ...(trader ? { trader } : {}),
  });
  it("keeps the keeper's latest swap per pair and ignores everyone else", () => {
    const keeper = "0x8626F6940E2eb28930eFb4CeF49B2d1F2C9C1199";
    const k = keeper.toLowerCase();
    const m = lastKeeperSwaps(
      [
        swap("0xp1", 100, k),
        swap("0xp1", 300, k),
        swap("0xp1", 400, "0xsomeone"),
        swap("0xp2", 50),
        swap("0xp2", 200, k),
      ],
      keeper,
    );
    expect(m.get("0xp1")).toBe(300);
    expect(m.get("0xp2")).toBe(200);
    expect(lastKeeperSwaps([swap("0xp1", 1, k)], undefined).size).toBe(0);
  });
});

it("combinedSource: synthetic wins, then chainlink, then peg", () => {
  expect(combinedSource("peg", "synthetic")).toBe("synthetic");
  expect(combinedSource("chainlink", "peg")).toBe("chainlink");
  expect(combinedSource("peg", "peg")).toBe("peg");
});
