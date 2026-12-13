/**
 * Keeper settings: the deadband, the hard limits and the inventory targets. Market sources and
 * the staleness window are shared with the web app (@aether/contracts/config/market.ts); feed
 * addresses live in chains.ts with the rest of the chain data.
 *
 * Amounts are in whole tokens / whole native units as decimal strings (parsed with the token's
 * own decimals), USD as plain numbers.
 */
import { MARKET } from "@aether/contracts/config/market";

export interface KeeperLimits {
  /** Act only when |pool / market − 1| exceeds this, in percent. */
  readonly deadbandPct: number;
  /**
   * Trades aim just inside the deadband edge, at deadbandPct × (1 − edgeInset), not at the
   * market price: the pool ends inside the band, so the next cycle has nothing to do (no
   * oscillation around the midpoint, no dust trade from rounding at the exact edge).
   */
  readonly edgeInset: number;
  /** Largest single trade per pool, valued at market price. A bigger move is spread over cycles. */
  readonly maxTradeUsd: number;
  /** Per-pool overrides of maxTradeUsd, by pair label (e.g. "WBTC/USDC"). */
  readonly maxTradeUsdByPool: Readonly<Record<string, number>>;
  readonly maxTradesPerCycle: number;
  /** Native spent per cycle (native swap inputs + estimated gas), in whole native units. */
  readonly maxNativeSpendPerCycle: string;
  /** Gas units budgeted per swap (approve + swap), for the native cap and the profitability bar. */
  readonly gasUnitsPerTrade: bigint;
  /**
   * A trade must clear: |deviation| > LP fee (0.30%) + estimated gas as a % of the trade + this
   * extra margin. Otherwise it is skipped as unprofitable.
   */
  readonly minEdgeOverCostPct: number;
  /** Slippage guard on every swap: amountOutMin = expected × (1 − this). */
  readonly slippageBps: bigint;
  /** Swap deadline: latest block time + this. */
  readonly deadlineSec: number;
  readonly stalenessSec: number;
}

export const DEFAULT_LIMITS: KeeperLimits = {
  deadbandPct: MARKET.deadbandPct,
  edgeInset: 0.02,
  maxTradeUsd: 50_000,
  maxTradeUsdByPool: {},
  maxTradesPerCycle: 4,
  maxNativeSpendPerCycle: "0.01",
  gasUnitsPerTrade: 250_000n,
  minEdgeOverCostPct: 0,
  slippageBps: 50n,
  deadlineSec: 300,
  stalenessSec: MARKET.stalenessSec,
};

/**
 * Inventory per token symbol (the wrapped native is held as native: "native"). The fund script
 * tops the keeper up to `target`; the keeper never trades below `floor` and warns when a
 * balance is under `floor × WARN_FACTOR`.
 */
export interface InventoryRule {
  readonly target: string;
  readonly floor: string;
}

export const INVENTORY: Readonly<Record<string, InventoryRule>> = {
  native: { target: "0.05", floor: "0.005" },
  USDC: { target: "200000", floor: "1000" },
  USDT: { target: "200000", floor: "1000" },
  DAI: { target: "200000", floor: "1000" },
  WBTC: { target: "5", floor: "0.05" },
  LINK: { target: "20000", floor: "100" },
  AETH: { target: "200000", floor: "1000" },
};

export const WARN_FACTOR = 1.5;
