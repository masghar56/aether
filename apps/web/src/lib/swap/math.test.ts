import { describe, expect, it } from "vitest";
import {
  getAmountIn,
  getAmountOut,
  getAmountsIn,
  getAmountsOut,
  impactTier,
  priceImpactPct,
} from "./math";

const E18 = 10n ** 18n;

describe("exact-in vs exact-out math", () => {
  it("matches the Uniswap V2 formula on a known case", () => {
    // 1 in, 10/10 pool: 0.997·1·10 / (10 + 0.997) = 0.906610893880149131…
    expect(getAmountOut(1n * E18, 10n * E18, 10n * E18)).toBe(906610893880149131n);
    // Inverse: to get exactly that out, you need ~1 in (rounded up by one wei).
    expect(getAmountIn(906610893880149131n, 10n * E18, 10n * E18)).toBe(1n * E18);
  });

  it("exact-out never under-delivers: out(in(y)) ≥ y", () => {
    for (const y of [1n, 12_345n, 3n * E18, 499n * E18]) {
      const x = getAmountIn(y, 1000n * E18, 500n * E18);
      expect(getAmountOut(x, 1000n * E18, 500n * E18)).toBeGreaterThanOrEqual(y);
      // …and one wei less would not be enough
      if (x > 1n) expect(getAmountOut(x - 1n, 1000n * E18, 500n * E18)).toBeLessThan(y + 1n);
    }
  });

  it("chains across hops in both directions", () => {
    const hops = [
      { reserveIn: 1000n * E18, reserveOut: 2000n * E18 },
      { reserveIn: 5000n * E18, reserveOut: 100n * E18 },
    ];
    const out = getAmountsOut(10n * E18, hops);
    expect(out).toHaveLength(3);
    const back = getAmountsIn(out[2] ?? 0n, hops);
    expect(back[2]).toBe(out[2]);
    // The computed input really delivers that output, and isn't more than we started with
    // (intermediate flooring means slightly less input can suffice).
    expect(getAmountsOut(back[0] ?? 0n, hops)[2]).toBeGreaterThanOrEqual(out[2] ?? 0n);
    expect(back[0]).toBeLessThanOrEqual(10n * E18);
  });

  it("rejects asking for the whole reserve", () => {
    expect(() => getAmountIn(100n, 1000n, 100n)).toThrow(/liquidity/);
  });
});

describe("priceImpactPct", () => {
  const pool = { reserveIn: 1_000_000n * E18, reserveOut: 1_000_000n * E18 };

  it("is ~0 for a tiny trade in a deep pool, and excludes the LP fee", () => {
    const amountIn = 1n * E18;
    const out = getAmountOut(amountIn, pool.reserveIn, pool.reserveOut);
    expect(priceImpactPct(amountIn, out, [pool])).toBeLessThan(0.001);
  });

  it("matches x/(x+Δx) for a single hop: 10% of the pool ≈ 9.06%", () => {
    const amountIn = 100_000n * E18;
    const out = getAmountOut(amountIn, pool.reserveIn, pool.reserveOut);
    // With fee excluded: impact = Δx·0.997 / (x + Δx·0.997) = 9.0661%
    expect(priceImpactPct(amountIn, out, [pool])).toBeCloseTo(9.0661, 3);
  });

  it("models the shallow WETH pool: $100 into $60/side ≈ 62%", () => {
    const weth = { reserveIn: 60n * 10n ** 6n, reserveOut: 2n * 10n ** 16n }; // 60 USDC / 0.02 WETH
    const amountIn = 100n * 10n ** 6n;
    const out = getAmountOut(amountIn, weth.reserveIn, weth.reserveOut);
    expect(priceImpactPct(amountIn, out, [weth])).toBeCloseTo(62.43, 1);
  });

  it("compounds over hops", () => {
    const amountIn = 100_000n * E18;
    const hops = [pool, pool];
    const [, , out] = getAmountsOut(amountIn, hops);
    const one = priceImpactPct(amountIn, getAmountOut(amountIn, pool.reserveIn, pool.reserveOut), [
      pool,
    ]);
    expect(priceImpactPct(amountIn, out ?? 0n, hops)).toBeGreaterThan(one);
  });
});

describe("impactTier boundaries", () => {
  it.each([
    [0, "low"],
    [0.99, "low"],
    [1, "medium"],
    [4.99, "medium"],
    [5, "high"],
    [14.99, "high"],
    [15, "high"],
    [15.0001, "blocked"],
    [80, "blocked"],
  ] as const)("%s%% → %s", (pct, tier) => {
    expect(impactTier(pct)).toBe(tier);
  });
});
