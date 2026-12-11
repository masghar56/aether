import { describe, expect, it } from "vitest";
import {
  deriveOtherAmount,
  impliedPrice,
  liquidityForPercent,
  lpMinted,
  MINIMUM_LIQUIDITY,
  positionBreakdown,
  removalAmounts,
  routerUsedAmounts,
  shareAfterDeposit,
  sqrt,
} from "./math";

const E6 = 10n ** 6n;
const E18 = 10n ** 18n;

describe("optimal amount derivation (both directions)", () => {
  // 1M USDC (6 dec) / 400k AETH (18 dec) → AETH $2.50
  const rUsdc = 1_000_000n * E6;
  const rAeth = 400_000n * E18;

  it("typing A derives B at the reserve ratio", () => {
    expect(deriveOtherAmount(250n * E6, rUsdc, rAeth)).toBe(100n * E18);
  });
  it("typing B derives A at the same ratio", () => {
    expect(deriveOtherAmount(100n * E18, rAeth, rUsdc)).toBe(250n * E6);
  });
  it("an empty pool derives nothing: the first LP sets both sides", () => {
    expect(deriveOtherAmount(1n, 0n, 0n)).toBeUndefined();
  });
  it("the router keeps all of one side and only the matching part of the other", () => {
    // desired: 250 USDC + 150 AETH → uses 250 USDC + 100 AETH, 50 AETH unused
    expect(routerUsedAmounts(250n * E6, 150n * E18, rUsdc, rAeth)).toEqual({
      usedA: 250n * E6,
      usedB: 100n * E18,
      unusedA: 0n,
      unusedB: 50n * E18,
    });
    // desired: 500 USDC + 100 AETH → uses 250 USDC (A is the excess side)
    expect(routerUsedAmounts(500n * E6, 100n * E18, rUsdc, rAeth)).toMatchObject({
      usedA: 250n * E6,
      unusedA: 250n * E6,
      unusedB: 0n,
    });
  });
});

describe("first-LP price implication", () => {
  it("the deposited ratio is the price", () => {
    const p = impliedPrice(1000n * E6, 6, 400n * E18, 18);
    expect(p?.bPerA).toBeCloseTo(0.4, 12); // 0.4 AETH per USDC
    expect(p?.aPerB).toBeCloseTo(2.5, 12); // $2.50 per AETH
    expect(impliedPrice(0n, 6, 1n, 18)).toBeUndefined();
  });
});

describe("LP minted and pool share (AetherPair.mint formula)", () => {
  it("first deposit: sqrt(a·b) − MINIMUM_LIQUIDITY, and the burned 1000 counts in the supply", () => {
    const minted = lpMinted({
      amountA: 4n * E18,
      amountB: 9n * E18,
      reserveA: 0n,
      reserveB: 0n,
      totalSupply: 0n,
    });
    expect(minted).toBe(6n * E18 - MINIMUM_LIQUIDITY);
    // You own everything except the locked 1000 wei.
    expect(shareAfterDeposit({ minted, userLp: 0n, totalSupply: 0n })).toBeCloseTo(100, 3);
  });
  it("a deposit too small to clear MINIMUM_LIQUIDITY mints nothing", () => {
    expect(
      lpMinted({ amountA: 1000n, amountB: 1000n, reserveA: 0n, reserveB: 0n, totalSupply: 0n }),
    ).toBe(0n);
  });
  it("later deposits mint pro rata, limited by the scarcer side", () => {
    const pool = { reserveA: 100n * E18, reserveB: 200n * E18, totalSupply: 50n * E18 };
    expect(lpMinted({ ...pool, amountA: 10n * E18, amountB: 20n * E18 })).toBe(5n * E18);
    // excess B doesn't buy extra LP
    expect(lpMinted({ ...pool, amountA: 10n * E18, amountB: 30n * E18 })).toBe(5n * E18);
    // 5 of 55 = 9.0909%; holding 5 already → 10 of 55
    expect(shareAfterDeposit({ minted: 5n * E18, userLp: 0n, totalSupply: 50n * E18 })).toBeCloseTo(
      9.0909,
      3,
    );
    expect(
      shareAfterDeposit({ minted: 5n * E18, userLp: 5n * E18, totalSupply: 50n * E18 }),
    ).toBeCloseTo(18.1818, 3);
  });
  it("sqrt is exact on perfect squares and floors otherwise", () => {
    expect(sqrt(10n ** 36n)).toBe(10n ** 18n);
    expect(sqrt(99n)).toBe(9n);
  });
});

describe("removal", () => {
  it("MAX is the exact LP balance, never a percentage of it", () => {
    const odd = 123_456_789_012_345_678_901n;
    expect(liquidityForPercent(odd, 100, false)).toBe(odd);
    expect(liquidityForPercent(odd, 37, true)).toBe(odd);
    expect(liquidityForPercent(odd, 50, false)).toBe(odd / 2n);
    expect(liquidityForPercent(odd, 0, false)).toBe(0n);
  });
  it("pays each side pro rata", () => {
    expect(removalAmounts(5n, 100n, 300n, 10n)).toEqual({ amountA: 50n, amountB: 150n });
  });
  it("a position counts wallet and staked LP together", () => {
    const b = positionBreakdown({
      walletLp: 3n,
      stakedLp: 2n,
      totalSupply: 10n,
      reserveA: 100n,
      reserveB: 300n,
    });
    expect(b).toEqual({ totalLp: 5n, amountA: 50n, amountB: 150n, sharePct: 50 });
  });
});
