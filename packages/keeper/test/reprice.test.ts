import { describe, expect, it } from "vitest";
import { parseUnits } from "viem";
import { amountOut } from "../src/math";
import type { MarketPrice, PoolState, TokenInfo } from "../src/plan";
import { planReprice, repriceTable } from "../src/reprice";

const tok = (symbol: string, decimals: number, n: number, isWrappedNative = false): TokenInfo => ({
  symbol,
  address: `0x${n.toString(16).padStart(40, "0")}`,
  decimals,
  isWrappedNative,
});
const USDC = tok("USDC", 6, 1);
const WBTC = tok("WBTC", 8, 2);
const WETH = tok("WETH", 18, 3, true);
const usd = (v: string): MarketPrice => ({
  ok: true,
  usd18: parseUnits(v, 18),
  source: "chainlink",
});

/** The seeded Sepolia shapes: WBTC/USDC $1M per side at $95,000; WETH/USDC 0.02 ETH at $3,000. */
const btcPool: PoolState = {
  label: "WBTC/USDC",
  address: "0x00000000000000000000000000000000000000b1",
  token0: USDC,
  token1: WBTC,
  reserve0: parseUnits("1000000", 6),
  reserve1: parseUnits((1_000_000 / 95_000).toFixed(8), 8),
};
const ethPool: PoolState = {
  label: "WETH/USDC",
  address: "0x00000000000000000000000000000000000000e1",
  token0: USDC,
  token1: WETH,
  reserve0: parseUnits("60", 6),
  reserve1: parseUnits("0.02", 18),
};
const prices = new Map<string, MarketPrice>([
  ["USDC", usd("1")],
  ["WBTC", usd("47900.279")],
  ["WETH", usd("1475.15")],
]);

describe("planReprice (one trade per pool, no caps)", () => {
  it("moves a pool ~50% off all the way to the market in ONE trade, however large", () => {
    const plan = planReprice([btcPool, ethPool], prices);
    for (const p of plan.pools) {
      expect(p.action.kind).toBe("trade");
      expect(Math.abs(p.deviationBeforePct ?? 0)).toBeGreaterThan(49);
      // Lands on the market price (rounding only), not at a deadband edge.
      expect(Math.abs(p.deviationAfterPct ?? 1)).toBeLessThan(1e-4);
    }
    const btc = plan.pools[0]?.action;
    if (btc?.kind !== "trade") throw new Error("expected a trade");
    // WBTC is dear in the pool: sell WBTC. ~$290k of it: far above the keeper's $50k cap.
    expect(btc.trade.sell.symbol).toBe("WBTC");
    expect(btc.trade.tradeUsd).toBeGreaterThan(200_000);
    expect(btc.trade.cappedBy).toEqual([]);
    expect(btc.trade.expectedOut).toBe(
      amountOut(btc.trade.amountIn, btcPool.reserve1, btcPool.reserve0),
    );
    expect(plan.sells.get("WBTC")?.amount).toBe(btc.trade.amountIn);
    expect(plan.sells.get("WETH")?.token.isWrappedNative).toBe(true);
  });

  it("sells the other side when the pool is cheap", () => {
    const cheap = new Map(prices).set("WBTC", usd("190000"));
    const p = planReprice([btcPool], cheap).pools[0];
    expect(p?.action.kind === "trade" && p.action.trade.sell.symbol).toBe("USDC");
    expect(Math.abs(p?.deviationAfterPct ?? 1)).toBeLessThan(1e-4);
  });

  it("skips a pool without both market prices (stale/missing feed), with the reason", () => {
    const stale = new Map(prices).set("WBTC", { ok: false, reason: "BTC/USD feed stale" });
    const p = planReprice([btcPool], stale).pools[0];
    expect(p?.action).toEqual({ kind: "skip", reason: "BTC/USD feed stale" });
    expect(p?.market).toBeUndefined();
  });

  it("leaves a pool already at the market alone, and a second plan after the trade is a no-op", () => {
    const first = planReprice([btcPool], prices).pools[0];
    if (first?.action.kind !== "trade") throw new Error("expected a trade");
    const { amountIn, expectedOut } = first.action.trade;
    const after: PoolState = {
      ...btcPool,
      reserve1: btcPool.reserve1 + amountIn,
      reserve0: btcPool.reserve0 - expectedOut,
    };
    const again = planReprice([after], prices);
    expect(again.pools[0]?.action.kind).toBe("skip");
    expect(again.sells.size).toBe(0);
  });

  it("prints before / market / deviation / trade / after per pool", () => {
    const t = repriceTable(planReprice([btcPool, ethPool], prices));
    expect(t).toMatch(/WBTC\/USDC\s+95,000\s+47,900.28\s+\+98\.\d\d%\s+sell [\d.]+ WBTC/);
    expect(t.split("\n")).toHaveLength(4);
  });
});
