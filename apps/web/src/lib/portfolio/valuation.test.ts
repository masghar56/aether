import { describe, expect, it } from "vitest";
import {
  aggregateChains,
  allocationSlices,
  buildPortfolio,
  derivePrices,
  pooledAmounts,
  type ChainPortfolioResult,
  type PositionInput,
} from "./valuation";

const USDC = "0x00000000000000000000000000000000000000c1";
const WETH = "0x00000000000000000000000000000000000000e1";
const AETH = "0x00000000000000000000000000000000000000a1";
const E18 = 10n ** 18n;
const E6 = 10n ** 6n;

// Pools: WETH/USDC at $3000, AETH/USDC at $2.5
const pools = [
  { token0: WETH, token1: USDC, reserve0: 10n * E18, reserve1: 30_000n * E6 },
  { token0: AETH, token1: USDC, reserve0: 1_000n * E18, reserve1: 2_500n * E6 },
];
const decimals = new Map([
  [USDC, 6],
  [WETH, 18],
  [AETH, 18],
]);
const prices = derivePrices({ pools, decimals, usdc: USDC });

const wethUsdc: PositionInput = {
  label: "WETH/USDC",
  pair: "0xp1",
  token0: WETH,
  token1: USDC,
  decimals0: 18,
  decimals1: 6,
  symbol0: "WETH",
  symbol1: "USDC",
  reserve0: 10n * E18,
  reserve1: 30_000n * E6,
  totalSupply: 1_000n * E18,
  walletLp: 100n * E18, // 10% → 1 WETH + 3000 USDC = $6000
  stakedLp: 50n * E18, // 5% → $3000
  pending: 4n * E18, // 4 AETH = $10
};

describe("pool-derived valuation", () => {
  it("prices through the pools with USDC = $1", () => {
    expect(prices.get(USDC)).toBe(1);
    expect(prices.get(WETH)).toBeCloseTo(3000);
    expect(prices.get(AETH)).toBeCloseTo(2.5);
  });

  it("LP pooled amounts floor like burn()", () => {
    expect(pooledAmounts(1n, 10n, 10n, 3n)).toEqual({ amount0: 3n, amount1: 3n });
    expect(pooledAmounts(5n, 10n, 10n, 0n)).toEqual({ amount0: 0n, amount1: 0n });
  });

  it("totals = tokens + wallet LP + staked LP + pending rewards, with shares summing to 1", () => {
    const p = buildPortfolio({
      prices,
      reward: { address: AETH, decimals: 18 },
      holdings: [
        { symbol: "ETH", priceKey: WETH, decimals: 18, balance: E18 / 2n, isNative: true }, // $1500
        { symbol: "USDC", priceKey: USDC, decimals: 6, balance: 500n * E6, isNative: false }, // $500
        { symbol: "AETH", priceKey: AETH, decimals: 18, balance: 0n, isNative: false },
      ],
      positions: [wethUsdc],
    });
    expect(p.totals.tokens).toBeCloseTo(2000);
    expect(p.totals.lp).toBeCloseTo(9000);
    expect(p.totals.rewards).toBeCloseTo(10);
    expect(p.totals.total).toBeCloseTo(11_010);
    const pos = p.positions[0];
    expect(pos?.walletValue).toBeCloseTo(6000);
    expect(pos?.stakedValue).toBeCloseTo(3000);
    expect(pos?.pooled0).toBe(15n * 10n ** 17n); // 1.5 WETH (wallet + staked)
    const shares =
      p.holdings.reduce((s, h) => s + h.share, 0) +
      p.positions.reduce((s, x) => s + x.share, 0) +
      p.totals.rewards / p.totals.total;
    expect(shares).toBeCloseTo(1, 10);
    expect(p.holdings[0]?.symbol).toBe("ETH"); // sorted by value
  });

  it("an unpriced token is shown but kept out of the total, and counted", () => {
    const p = buildPortfolio({
      prices,
      reward: undefined,
      holdings: [
        { symbol: "XYZ", priceKey: "0xdead", decimals: 18, balance: E18, isNative: false },
        { symbol: "USDC", priceKey: USDC, decimals: 6, balance: E6, isNative: false },
      ],
      positions: [],
    });
    expect(p.totals.total).toBe(1);
    expect(p.unpriced).toBe(1);
    expect(p.holdings.find((h) => h.symbol === "XYZ")?.value).toBeUndefined();
  });
});

describe("allocation", () => {
  it("labels only the largest slices and merges the tail into Other", () => {
    const s = allocationSlices([
      { label: "A", value: 70 },
      { label: "B", value: 20 },
      { label: "C", value: 8.5 },
      { label: "D", value: 1 },
      { label: "E", value: 0.5 },
      { label: "F", value: undefined },
    ]);
    expect(s.map((x) => x.label)).toEqual(["A", "B", "C", "Other (2)"]);
    expect(s.map((x) => x.labelled)).toEqual([true, true, true, false]);
    expect(s.reduce((t, x) => t + x.share, 0)).toBeCloseTo(1);
    expect(allocationSlices([{ label: "x", value: 0 }])).toEqual([]);
  });
});

describe("multi-chain aggregation", () => {
  const ok = (chainId: number, total: number): ChainPortfolioResult => ({
    chainId,
    status: "ok",
    portfolio: {
      holdings: [],
      positions: [],
      totals: { tokens: total, lp: 0, rewards: 0, total },
      unpriced: 0,
    },
  });

  it("sums the chains that answered and marks a failed one unavailable, never $0", () => {
    const s = aggregateChains([
      ok(11155111, 100),
      { chainId: 84532, status: "error", error: "timeout" },
      ok(97, 50),
    ]);
    expect(s.total).toBe(150);
    expect(s.unavailable).toEqual([84532]);
    expect(s.complete).toBe(false);
    expect(s.perChain.find((c) => c.chainId === 84532)).toEqual({
      chainId: 84532,
      total: undefined,
      status: "error",
    });
  });

  it("a slow chain is 'loading', not missing, and doesn't hold back the others", () => {
    const s = aggregateChains([ok(1, 10), { chainId: 2, status: "loading" }]);
    expect(s.total).toBe(10);
    expect(s.loading).toEqual([2]);
    expect(aggregateChains([ok(1, 10)]).complete).toBe(true);
  });
});
