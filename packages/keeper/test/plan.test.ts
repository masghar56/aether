import { describe, expect, it } from "vitest";
import { parseUnits } from "viem";
import { DEFAULT_LIMITS, type InventoryRule, type KeeperLimits } from "../src/config";
import { amountOut } from "../src/math";
import {
  planCycle,
  type MarketPrice,
  type PlanInput,
  type PoolPlan,
  type PoolState,
  type TokenInfo,
} from "../src/plan";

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
/** USDC $1, WETH $3,000 (the native price prices gas), WBTC at `btc`. */
const btcPrices = (btc: string) =>
  new Map<string, MarketPrice>([
    ["USDC", usd("1")],
    ["WETH", usd("3000")],
    ["WBTC", usd(btc)],
  ]);

/** WBTC/USDC pool, $1M per side, priced at `poolPrice` USDC per WBTC. token0 = USDC (lower address). */
function btcPool(poolPrice: number): PoolState {
  const usdcSide = 1_000_000n * 10n ** 6n;
  return {
    label: "WBTC/USDC",
    address: "0x00000000000000000000000000000000000000b1",
    token0: USDC,
    token1: WBTC,
    reserve0: usdcSide,
    reserve1: BigInt(Math.round((1_000_000 / poolPrice) * 1e8)),
  };
}

function ethPool(poolPrice: number, ethSide = "0.02"): PoolState {
  const eth = parseUnits(ethSide, 18);
  return {
    label: "WETH/USDC",
    address: "0x00000000000000000000000000000000000000e1",
    token0: USDC,
    token1: WETH,
    reserve0: BigInt(Math.round(Number(ethSide) * poolPrice * 1e6)),
    reserve1: eth,
  };
}

const RICH: Record<string, InventoryRule> = {
  native: { target: "10", floor: "0.001" },
  USDC: { target: "10000000", floor: "1" },
  WBTC: { target: "1000", floor: "0.0001" },
  DAI: { target: "10000000", floor: "1" },
};
const BIG_BALANCES = new Map<string, bigint>([
  ["USDC", parseUnits("5000000", 6)],
  ["WBTC", parseUnits("100", 8)],
  ["WETH", parseUnits("5", 18)],
]);
const LIMITS: KeeperLimits = {
  ...DEFAULT_LIMITS,
  maxTradeUsd: 10_000_000,
  maxNativeSpendPerCycle: "10",
};

function input(over: Partial<PlanInput> & { pools: PoolState[] }): PlanInput {
  return {
    prices: new Map([
      ["USDC", usd("1")],
      ["WBTC", usd("50000")],
      ["WETH", usd("3000")],
      ["DAI", usd("1")],
    ]),
    balances: BIG_BALANCES,
    gasPriceWei: 1n, // ~free gas unless a test says otherwise
    wrappedNativeSymbol: "WETH",
    limits: LIMITS,
    inventory: RICH,
    ...over,
  };
}

/** Apply a planned trade to the pool's reserves exactly as the pair would. */
function applyTrade(plan: PoolPlan): PoolState {
  const a = plan.action;
  if (a.kind !== "trade") throw new Error(`expected a trade, got ${a.code}: ${a.reason}`);
  const p = plan.pool;
  const sell0 = a.sell.symbol === p.token0.symbol;
  const out = sell0
    ? amountOut(a.amountIn, p.reserve0, p.reserve1)
    : amountOut(a.amountIn, p.reserve1, p.reserve0);
  return sell0
    ? { ...p, reserve0: p.reserve0 + a.amountIn, reserve1: p.reserve1 - out }
    : { ...p, reserve0: p.reserve0 - out, reserve1: p.reserve1 + a.amountIn };
}

const only = (r: ReturnType<typeof planCycle>) => {
  const p = r.pools[0];
  if (!p) throw new Error("no pool in plan");
  return p;
};

describe("deadband", () => {
  it("does nothing inside the band (|deviation| ≤ 0.5%)", () => {
    for (const price of [50_000, 50_200, 49_800, 50_249]) {
      const p = only(planCycle(input({ pools: [btcPool(price)] })));
      expect(p.action).toMatchObject({ kind: "skip", code: "inBand" });
    }
  });

  it("market 5% above the pool: buys the dear side back to the lower band edge, not the midpoint", () => {
    // Pool 50,000, market 52,500: WBTC cheap in the pool (−4.76%). Buy WBTC with USDC.
    const r = planCycle(
      input({
        pools: [btcPool(50_000)],
        prices: btcPrices("52500"),
      }),
    );
    const p = only(r);
    expect(p.action).toMatchObject({
      kind: "trade",
      sell: { symbol: "USDC" },
      buy: { symbol: "WBTC" },
    });
    const after = applyTrade(p);
    const next = only(
      planCycle(
        input({
          pools: [after],
          prices: btcPrices("52500"),
        }),
      ),
    );
    // Lands just inside the lower edge: −0.5% × (1 − 2% inset) = −0.49%, never past it …
    expect(next.deviationPct).toBeGreaterThan(-0.5);
    expect(next.deviationPct).toBeCloseTo(-0.49, 3);
    // … and the next cycle has nothing to do: no oscillation.
    expect(next.action).toMatchObject({ kind: "skip", code: "inBand" });
  });

  it("market 5% below the pool: sells to the upper band edge", () => {
    const prices = btcPrices("47500");
    const p = only(planCycle(input({ pools: [btcPool(50_000)], prices })));
    expect(p.action).toMatchObject({
      kind: "trade",
      sell: { symbol: "WBTC" },
      buy: { symbol: "USDC" },
    });
    const next = only(planCycle(input({ pools: [applyTrade(p)], prices })));
    expect(next.deviationPct).toBeLessThan(0.5);
    expect(next.deviationPct).toBeCloseTo(0.49, 3);
    expect(next.action).toMatchObject({ kind: "skip", code: "inBand" });
  });
});

describe("market prices", () => {
  it("a missing or rejected price (e.g. a stale feed) means no trade, with the reason", () => {
    const prices = new Map<string, MarketPrice>([
      ["USDC", usd("1")],
      ["WBTC", { ok: false, reason: "BTC/USD feed stale: updated 9000 s ago (limit 7200 s)" }],
    ]);
    const p = only(planCycle(input({ pools: [btcPool(60_000)], prices })));
    expect(p.marketPrice).toBeUndefined();
    expect(p.action).toMatchObject({ kind: "skip", code: "noPrice" });
    expect(p.action.kind === "skip" && p.action.reason).toMatch(/WBTC.*stale/);
  });
});

describe("inventory", () => {
  it("a balance at the floor blocks the trade", () => {
    const balances = new Map(BIG_BALANCES).set("WBTC", parseUnits("0.0001", 8)); // = floor
    const prices = btcPrices("45000"); // must sell WBTC
    const p = only(planCycle(input({ pools: [btcPool(50_000)], prices, balances })));
    expect(p.action).toMatchObject({ kind: "skip", code: "inventoryFloor" });
  });

  it("a balance just above the floor caps the trade at what's above it", () => {
    const balances = new Map(BIG_BALANCES).set("WBTC", parseUnits("0.0101", 8)); // 0.01 above
    const prices = btcPrices("45000");
    const p = only(planCycle(input({ pools: [btcPool(50_000)], prices, balances })));
    expect(p.action).toMatchObject({
      kind: "trade",
      amountIn: parseUnits("0.01", 8),
      cappedBy: ["inventory"],
    });
  });

  it("warns when a balance is under 1.5 × its floor", () => {
    const balances = new Map(BIG_BALANCES).set("USDC", parseUnits("1.2", 6));
    const r = planCycle(input({ pools: [btcPool(50_000)], balances }));
    expect(r.warnings.join("\n")).toMatch(/USDC balance 1.2 is near its floor 1/);
  });
});

describe("profitability", () => {
  it("skips a deviation that doesn't clear fee + gas", () => {
    // Shallow $60 pool 0.8% off; gas 1,000 gwei × 250k = 0.25 ETH ≈ $750 ≫ the ~$0.2 trade.
    const p = only(planCycle(input({ pools: [ethPool(3_024)], gasPriceWei: 1_000_000_000_000n })));
    expect(p.action).toMatchObject({ kind: "skip", code: "unprofitable" });
    expect(p.action.kind === "skip" && p.action.reason).toMatch(/fee 0.3% \+ gas/);
  });

  it("the same deviation trades when gas is negligible", () => {
    const p = only(planCycle(input({ pools: [ethPool(3_024)], gasPriceWei: 1n })));
    expect(p.action.kind).toBe("trade");
  });

  it("a configured margin raises the bar", () => {
    const p = only(
      planCycle(
        input({
          pools: [btcPool(50_500)],
          limits: { ...LIMITS, deadbandPct: 0.5, minEdgeOverCostPct: 1 },
        }),
      ),
    );
    // 0.99% deviation > band, but < 0.3% fee + 1% margin.
    expect(p.action).toMatchObject({ kind: "skip", code: "unprofitable" });
  });
});

describe("hard limits", () => {
  it("caps a trade at maxTradeUsd (per-pool override wins)", () => {
    const prices = btcPrices("60000");
    const limits = {
      ...LIMITS,
      maxTradeUsd: 1_000_000,
      maxTradeUsdByPool: { "WBTC/USDC": 25_000 },
    };
    const p = only(planCycle(input({ pools: [btcPool(50_000)], prices, limits })));
    expect(p.action).toMatchObject({ kind: "trade", cappedBy: ["maxTradeUsd"] });
    expect(p.action.kind === "trade" && p.action.tradeUsd).toBeCloseTo(25_000, 0);
  });

  it("stops at maxTradesPerCycle, worst deviation first", () => {
    const a = { ...btcPool(50_000), label: "WBTC/USDC" };
    const b = {
      ...btcPool(50_000),
      label: "WBTC/USDC#2",
      address: "0x00000000000000000000000000000000000000b2" as const,
      reserve1: BigInt(Math.round((1_000_000 / 40_000) * 1e8)),
    };
    const prices = btcPrices("55000");
    const r = planCycle(
      input({ pools: [a, b], prices, limits: { ...LIMITS, maxTradesPerCycle: 1 } }),
    );
    // b (40,000 vs 55,000: −27%) is worse than a (−9%), so b trades and a hits the limit.
    expect(r.pools[1]?.action.kind).toBe("trade");
    expect(r.pools[0]?.action).toMatchObject({ kind: "skip", code: "maxTrades" });
    expect(r.trades).toBe(1);
  });

  it("caps native spent per cycle (native input + gas)", () => {
    // WETH 2× dear in the pool → sell native. Budget 0.001 ETH, gas 250k × 1 gwei = 0.00025 ETH.
    const limits = { ...LIMITS, maxNativeSpendPerCycle: "0.001" };
    const p = only(
      planCycle(input({ pools: [ethPool(6_000, "2")], gasPriceWei: 10n ** 9n, limits })),
    );
    expect(p.action).toMatchObject({
      kind: "trade",
      sell: { symbol: "WETH" },
      cappedBy: ["nativeBudget"],
    });
    expect(p.action.kind === "trade" && p.action.amountIn).toBe(parseUnits("0.00075", 18));
  });

  it("skips when the native budget can't even cover gas", () => {
    const limits = { ...LIMITS, maxNativeSpendPerCycle: "0.0001" };
    const p = only(planCycle(input({ pools: [btcPool(60_000)], gasPriceWei: 10n ** 9n, limits })));
    expect(p.action).toMatchObject({ kind: "skip", code: "nativeBudget" });
  });
});
