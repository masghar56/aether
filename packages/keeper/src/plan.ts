/**
 * One cycle's decisions, from data alone: no I/O, so every rule is unit-tested. Given pool
 * reserves, market prices, the keeper's balances and the gas price, it returns per pool either
 * a trade (with the caps that shaped it) or a skip with its reason.
 *
 * Order of rules for a pool outside the deadband:
 *   1. size: exact input to reach the deadband edge (math.inputToReachPrice)
 *   2. caps: max trade USD (per pool), inventory above the floor, native budget per cycle
 *   3. max trades per cycle (pools are taken worst-deviation first)
 *   4. profitability: |deviation| must exceed fee + gas (as % of the trade) + margin
 */
import { parseUnits } from "viem";
import { INVENTORY, WARN_FACTOR, type InventoryRule, type KeeperLimits } from "./config";
import {
  amountOut,
  deviationPpm,
  edgePpm,
  inputToReachPrice,
  marketRatio,
  unitsForUsd18,
  usdValue18,
} from "./math";

export interface TokenInfo {
  readonly symbol: string;
  readonly address: `0x${string}`;
  readonly decimals: number;
  /** The chain's wrapped native: the keeper spends / receives native for it. */
  readonly isWrappedNative: boolean;
}

export interface PoolState {
  readonly label: string;
  readonly address: `0x${string}`;
  readonly token0: TokenInfo;
  readonly token1: TokenInfo;
  readonly reserve0: bigint;
  readonly reserve1: bigint;
}

export type PriceSource = "chainlink" | "peg" | "synthetic";

export type MarketPrice =
  | { readonly ok: true; readonly usd18: bigint; readonly source: PriceSource }
  | { readonly ok: false; readonly reason: string };

export interface PlanInput {
  readonly pools: readonly PoolState[];
  /** By token symbol. */
  readonly prices: ReadonlyMap<string, MarketPrice>;
  /** Keeper balances by symbol; the wrapped native's entry is the keeper's NATIVE balance. */
  readonly balances: ReadonlyMap<string, bigint>;
  readonly gasPriceWei: bigint;
  /** Symbol of the wrapped native (its market price prices the gas). */
  readonly wrappedNativeSymbol: string;
  readonly limits: KeeperLimits;
  readonly inventory?: Readonly<Record<string, InventoryRule>>;
}

export type SkipCode =
  "noPrice" | "inBand" | "unprofitable" | "inventoryFloor" | "maxTrades" | "nativeBudget" | "dust";

export interface PlannedTrade {
  readonly kind: "trade";
  readonly sell: TokenInfo;
  readonly buy: TokenInfo;
  readonly amountIn: bigint;
  readonly expectedOut: bigint;
  readonly tradeUsd: number;
  /** Deviation the pool should land at, in percent (just inside the deadband edge). */
  readonly targetDeviationPct: number;
  /** Limits that made the trade smaller than the full move, e.g. ["maxTradeUsd"]. */
  readonly cappedBy: readonly string[];
  /** fee + gas + margin, in percent of the trade. */
  readonly requiredDeviationPct: number;
}

export interface Skip {
  readonly kind: "skip";
  readonly code: SkipCode;
  readonly reason: string;
}

export interface PoolPlan {
  readonly pool: PoolState;
  /** Base/quote as in the pair's label, for display. */
  readonly base: string;
  readonly quote: string;
  /** Price of base in quote, whole units (display only). */
  readonly poolPrice: number;
  readonly marketPrice: number | undefined;
  readonly deviationPct: number | undefined;
  readonly action: PlannedTrade | Skip;
}

export interface CyclePlan {
  readonly pools: readonly PoolPlan[];
  readonly warnings: readonly string[];
  readonly trades: number;
  /** Native the planned trades would spend (inputs + estimated gas), raw. */
  readonly nativeSpend: bigint;
}

const LP_FEE_PCT = 0.3;

const toNum = (v: bigint, decimals: number) => Number(v) / 10 ** decimals;
const usdNum = (usd18: bigint) => Number(usd18) / 1e18;

function priceOfBase(pool: PoolState, base: string): number {
  const p01 =
    toNum(pool.reserve1, pool.token1.decimals) / toNum(pool.reserve0, pool.token0.decimals);
  return pool.token0.symbol === base ? p01 : 1 / p01;
}

export function planCycle(input: PlanInput): CyclePlan {
  const { limits } = input;
  const rules = input.inventory ?? INVENTORY;
  const balances = new Map(input.balances);
  const ruleKey = (t: TokenInfo) => (t.isWrappedNative ? "native" : t.symbol);
  const balanceOf = (t: TokenInfo) => balances.get(t.symbol) ?? 0n;
  const floorOf = (t: TokenInfo) => {
    const r = rules[ruleKey(t)];
    return r ? parseUnits(r.floor, t.decimals) : 0n;
  };

  // Inventory warnings: under floor × WARN_FACTOR, before anything is spent.
  const warnings: string[] = [];
  const seen = new Set<string>();
  for (const p of input.pools) {
    for (const t of [p.token0, p.token1]) {
      if (seen.has(t.symbol)) continue;
      seen.add(t.symbol);
      const floor = floorOf(t);
      const bal = balanceOf(t);
      if (floor > 0n && Number(bal) < Number(floor) * WARN_FACTOR) {
        const name = t.isWrappedNative ? `native (${t.symbol})` : t.symbol;
        warnings.push(
          `${name} balance ${toNum(bal, t.decimals)} is near its floor ${toNum(floor, t.decimals)}: ` +
            `top up the keeper (pnpm keeper fund)`,
        );
      }
    }
  }

  const nativePrice = input.prices.get(input.wrappedNativeSymbol);
  const gasWei = limits.gasUnitsPerTrade * input.gasPriceWei;
  const gasUsd18 = nativePrice?.ok ? (gasWei * nativePrice.usd18) / 10n ** 18n : undefined;
  const nativeCap = parseUnits(limits.maxNativeSpendPerCycle, 18);
  const bandPpm = BigInt(Math.round(limits.deadbandPct * 10_000));
  const targetPpm = edgePpm(limits.deadbandPct, limits.edgeInset);

  // 1. Deviation per pool; candidates outside the band.
  interface Candidate {
    pool: PoolState;
    base: string;
    quote: string;
    devPpm: bigint;
    pNum: bigint;
    pDen: bigint;
    usd0: bigint;
    usd1: bigint;
  }
  const results = new Map<PoolState, PoolPlan>();
  const candidates: Candidate[] = [];
  for (const pool of input.pools) {
    const [base = pool.token0.symbol, quote = pool.token1.symbol] = pool.label.split("/");
    const poolPrice = priceOfBase(pool, base);
    const p0 = input.prices.get(pool.token0.symbol);
    const p1 = input.prices.get(pool.token1.symbol);
    const missing = [p0, p1].find((p): p is { ok: false; reason: string } => !p || !p.ok);
    if (!p0 || !p1 || !p0.ok || !p1.ok) {
      const which = !p0 || !p0.ok ? pool.token0.symbol : pool.token1.symbol;
      results.set(pool, {
        pool,
        base,
        quote,
        poolPrice,
        marketPrice: undefined,
        deviationPct: undefined,
        action: {
          kind: "skip",
          code: "noPrice",
          reason: `no market price for ${which}: ${missing?.reason ?? "no source configured"}`,
        },
      });
      continue;
    }
    const { pNum, pDen } = marketRatio(
      p0.usd18,
      pool.token0.decimals,
      p1.usd18,
      pool.token1.decimals,
    );
    const devPpm = deviationPpm(pool.reserve0, pool.reserve1, pNum, pDen);
    const mkt01 = usdNum(p0.usd18) / usdNum(p1.usd18);
    const marketPrice = pool.token0.symbol === base ? mkt01 : 1 / mkt01;
    // Deviation in the label's orientation (base priced in quote).
    const devPct = (pool.token0.symbol === base ? 1 : -1) * (Number(devPpm) / 10_000);
    const plan: PoolPlan = {
      pool,
      base,
      quote,
      poolPrice,
      marketPrice,
      deviationPct: devPct,
      action: {
        kind: "skip",
        code: "inBand",
        reason: `|deviation| ${Math.abs(Number(devPpm) / 10_000).toFixed(3)}% ≤ deadband ${limits.deadbandPct}%`,
      },
    };
    results.set(pool, plan);
    if ((devPpm < 0n ? -devPpm : devPpm) > bandPpm) {
      candidates.push({ pool, base, quote, devPpm, pNum, pDen, usd0: p0.usd18, usd1: p1.usd18 });
    }
  }

  // 2.–4. Worst deviation first; caps, limits, profitability.
  candidates.sort((a, b) => {
    const da = a.devPpm < 0n ? -a.devPpm : a.devPpm;
    const db = b.devPpm < 0n ? -b.devPpm : b.devPpm;
    return da > db ? -1 : da < db ? 1 : 0;
  });
  let trades = 0;
  let nativeSpend = 0n;
  for (const c of candidates) {
    const prior = results.get(c.pool);
    if (!prior) continue;
    const skip = (code: SkipCode, reason: string) =>
      results.set(c.pool, { ...prior, action: { kind: "skip", code, reason } });

    const sell0 = c.devPpm > 0n; // token0 is dear in the pool: sell it
    const sell = sell0 ? c.pool.token0 : c.pool.token1;
    const buy = sell0 ? c.pool.token1 : c.pool.token0;
    const rIn = sell0 ? c.pool.reserve0 : c.pool.reserve1;
    const rOut = sell0 ? c.pool.reserve1 : c.pool.reserve0;
    const usdIn = sell0 ? c.usd0 : c.usd1;
    // Target, in "rOut per rIn" raw units, at the deadband edge on the side the pool is on.
    let amount = sell0
      ? inputToReachPrice(rIn, rOut, c.pNum * (1_000_000n + targetPpm), c.pDen * 1_000_000n)
      : inputToReachPrice(rIn, rOut, c.pDen * 1_000_000n, c.pNum * (1_000_000n - targetPpm));
    const cappedBy: string[] = [];

    const maxUsd = limits.maxTradeUsdByPool[c.pool.label] ?? limits.maxTradeUsd;
    const maxIn = unitsForUsd18(parseUnits(String(maxUsd), 18), sell.decimals, usdIn);
    if (amount > maxIn) {
      amount = maxIn;
      cappedBy.push("maxTradeUsd");
    }

    const available = balanceOf(sell) - floorOf(sell);
    if (available <= 0n) {
      skip(
        "inventoryFloor",
        `keeper ${sell.symbol} ${toNum(balanceOf(sell), sell.decimals)} is at or below its floor ` +
          `${toNum(floorOf(sell), sell.decimals)}`,
      );
      continue;
    }
    if (amount > available) {
      amount = available;
      cappedBy.push("inventory");
    }

    if (trades >= limits.maxTradesPerCycle) {
      skip("maxTrades", `max ${limits.maxTradesPerCycle} trades per cycle reached`);
      continue;
    }

    const nativeLeft = nativeCap - nativeSpend - gasWei;
    if (nativeLeft < 0n) {
      skip(
        "nativeBudget",
        `native budget ${limits.maxNativeSpendPerCycle} per cycle used up (gas)`,
      );
      continue;
    }
    if (sell.isWrappedNative && amount > nativeLeft) {
      if (nativeLeft === 0n) {
        skip("nativeBudget", `native budget ${limits.maxNativeSpendPerCycle} per cycle used up`);
        continue;
      }
      amount = nativeLeft;
      cappedBy.push("nativeBudget");
    }

    const out = amountOut(amount, rIn, rOut);
    if (amount === 0n || out === 0n) {
      skip("dust", "the move rounds to zero tokens");
      continue;
    }

    const tradeUsd18 = usdValue18(amount, sell.decimals, usdIn);
    const absDevPct = Math.abs(Number(c.devPpm) / 10_000);
    if (gasUsd18 === undefined) {
      skip("unprofitable", `no market price for ${input.wrappedNativeSymbol}: gas cost unknown`);
      continue;
    }
    const gasPct = tradeUsd18 > 0n ? (usdNum(gasUsd18) / usdNum(tradeUsd18)) * 100 : Infinity;
    const required = LP_FEE_PCT + gasPct + limits.minEdgeOverCostPct;
    if (absDevPct <= required) {
      skip(
        "unprofitable",
        `|deviation| ${absDevPct.toFixed(3)}% ≤ fee ${LP_FEE_PCT}% + gas ${gasPct.toFixed(3)}%` +
          (limits.minEdgeOverCostPct ? ` + margin ${limits.minEdgeOverCostPct}%` : ""),
      );
      continue;
    }

    trades++;
    nativeSpend += gasWei + (sell.isWrappedNative ? amount : 0n);
    balances.set(sell.symbol, balanceOf(sell) - amount);
    balances.set(buy.symbol, balanceOf(buy) + out);
    const targetDev = Number(targetPpm) / 10_000;
    results.set(c.pool, {
      ...prior,
      action: {
        kind: "trade",
        sell,
        buy,
        amountIn: amount,
        expectedOut: out,
        tradeUsd: usdNum(tradeUsd18),
        targetDeviationPct:
          (c.pool.token0.symbol === c.base ? 1 : -1) * (sell0 ? targetDev : -targetDev),
        cappedBy,
        requiredDeviationPct: required,
      },
    });
  }

  return {
    pools: input.pools.map((p) => results.get(p)).filter((p): p is PoolPlan => p !== undefined),
    warnings,
    trades,
    nativeSpend,
  };
}
