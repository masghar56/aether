import { describe, expect, it } from "vitest";
import { amountOut, deviationPpm, inputToReachPrice, isqrt, marketRatio } from "../src/math";

/** Apply a swap of `a` of X exactly as the pair does; return the new reserves. */
function swapX(x: bigint, y: bigint, a: bigint): [bigint, bigint] {
  return [x + a, y - amountOut(a, x, y)];
}

/** (y/x) / (pNum/pDen) − 1 as a float, from bigints (exact ratio first). */
function rel(x: bigint, y: bigint, pNum: bigint, pDen: bigint): number {
  const SCALE = 10n ** 18n;
  return Number((y * pDen * SCALE) / (x * pNum)) / 1e18 - 1;
}

describe("isqrt", () => {
  it("is the floor square root, including big values", () => {
    for (const n of [
      0n,
      1n,
      2n,
      3n,
      4n,
      15n,
      16n,
      17n,
      10n ** 40n,
      10n ** 40n - 1n,
      2n ** 200n + 12345n,
    ]) {
      const r = isqrt(n);
      expect(r * r <= n).toBe(true);
      expect((r + 1n) * (r + 1n) > n).toBe(true);
    }
  });
});

describe("inputToReachPrice lands on the target (0.30% fee included), no iteration", () => {
  // Reserve shapes: deep 6/6-dec stables, 8/6 BTC-like, 18/6 shallow ETH-like, 18/18 skewed,
  // and a tiny pool where integer rounding matters most.
  const SHAPES: { name: string; x: bigint; y: bigint }[] = [
    { name: "deep stable 1M/1M (6/6 dec)", x: 1_000_000n * 10n ** 6n, y: 1_000_000n * 10n ** 6n },
    { name: "WBTC/USDC 10.5 BTC / $1M (8/6)", x: 1_052_631_578n, y: 1_000_000n * 10n ** 6n },
    { name: "shallow WETH/USDC 0.02 ETH / $60 (18/6)", x: 2n * 10n ** 16n, y: 60n * 10n ** 6n },
    { name: "skewed 18/18 (1 : 125000)", x: 24n * 10n ** 18n, y: 3_000_000n * 10n ** 18n },
    { name: "tiny 10k/10k raw units", x: 10_000n, y: 10_000n },
  ];
  // Target = current price × (1 − drop): 0.1%, 1%, 5%, 30%, 75% lower.
  const DROPS_PPM = [1_000n, 10_000n, 50_000n, 300_000n, 750_000n];

  for (const s of SHAPES) {
    for (const drop of DROPS_PPM) {
      it(`${s.name}, price −${Number(drop) / 10_000}%`, () => {
        const pNum = s.y * (1_000_000n - drop);
        const pDen = s.x * 1_000_000n;
        const a = inputToReachPrice(s.x, s.y, pNum, pDen);
        expect(a).toBeGreaterThan(0n);
        const [x2, y2] = swapX(s.x, s.y, a);
        const after = rel(x2, y2, pNum, pDen);
        // Never past the target (the pool floors its output, we floor a) …
        expect(after).toBeGreaterThanOrEqual(-1e-12);
        // … and within tolerance of it. Tiny pools: one raw unit of rounding.
        // Integer rounding: about one raw unit of the smaller reserve.
        const tol = 1e-9 + 2 / Number(x2 < y2 ? x2 : y2);
        expect(after).toBeLessThan(tol);
        // One more raw unit would not have stopped short by more than the tolerance either.
        const [x3, y3] = swapX(s.x, s.y, a + 1n);
        expect(rel(x3, y3, pNum, pDen)).toBeLessThan(tol);
      });
    }
  }

  it("returns 0 when the pool is already at or below the target", () => {
    expect(inputToReachPrice(1000n, 1000n, 1n, 1n)).toBe(0n);
    expect(inputToReachPrice(1000n, 1000n, 2n, 1n)).toBe(0n);
  });

  it("selling the other side moves the price up by the same formula with roles swapped", () => {
    // Pool 1 X : 100 Y, target X = 120 Y. Sell Y so x/y falls to 1/120.
    const x = 10n ** 18n;
    const y = 100n * 10n ** 18n;
    const a = inputToReachPrice(y, x, 1n, 120n);
    const out = amountOut(a, y, x);
    const after = Number(((y + a) * 10n ** 18n) / (x - out)) / 1e18;
    expect(after).toBeGreaterThan(119.99);
    expect(after).toBeLessThanOrEqual(120);
  });
});

describe("deviation and market ratio", () => {
  it("prices X in Y raw units from two USD prices and decimals", () => {
    // WBTC (8 dec) at $50,000 in USDC (6 dec) at $1: 1e8 raw WBTC = 50,000e6 raw USDC.
    const { pNum, pDen } = marketRatio(50_000n * 10n ** 18n, 8, 10n ** 18n, 6);
    // Pool exactly at market: 1 WBTC : 50,000 USDC.
    expect(deviationPpm(10n ** 8n, 50_000n * 10n ** 6n, pNum, pDen)).toBe(0n);
    // Pool 10% dear: +100,000 ppm.
    expect(deviationPpm(10n ** 8n, 55_000n * 10n ** 6n, pNum, pDen)).toBe(100_000n);
  });
});
