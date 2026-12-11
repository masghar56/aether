import { describe, expect, it } from "vitest";
import { poolImpliedUsdPrices } from "./prices";

const USDC = "0xc1";
const WETH = "0xe7";
const LINK = "0x11";
const ORPHAN = "0x99";

describe("poolImpliedUsdPrices", () => {
  it("walks outward from USDC through the pools", () => {
    const decimals = new Map([
      [USDC, 6],
      [WETH, 18],
      [LINK, 18],
      [ORPHAN, 18],
    ]);
    const prices = poolImpliedUsdPrices(
      [
        // 0.02 WETH / 60 USDC → WETH $3000
        { token0: WETH, token1: USDC, reserve0: 2n * 10n ** 16n, reserve1: 60n * 10n ** 6n },
        // 0.02 WETH / 3.333 LINK → LINK = 0.006 WETH = $18
        {
          token0: LINK,
          token1: WETH,
          reserve0: 3_333_333_333_333_333_333n,
          reserve1: 2n * 10n ** 16n,
        },
      ],
      decimals,
      USDC,
    );
    expect(prices.get(USDC)).toBe(1);
    expect(prices.get(WETH)).toBeCloseTo(3000, 6);
    expect(prices.get(LINK)).toBeCloseTo(18, 4);
    expect(prices.has(ORPHAN)).toBe(false);
  });
});
