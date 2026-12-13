/**
 * One keeper cycle: read feeds, reserves, balances and gas; plan; log the table and every
 * decision; then (live only) send the trades in order, each simulated first. A failed send is
 * logged and the cycle goes on with the next pool; nothing is retried within a cycle.
 */
import type { Account, PublicClient, WalletClient } from "viem";
import type { Deployment } from "@aether/contracts/config/deployment";
import { DEFAULT_LIMITS, type InventoryRule, type KeeperLimits } from "./config";
import {
  readBalances,
  readMarketPrices,
  readPools,
  sendTrade,
  shortError,
  type KeeperNetwork,
  type SentTrade,
} from "./chain";
import { planTable, type Logger } from "./log";
import { planCycle, type CyclePlan } from "./plan";

export interface CycleContext {
  readonly net: KeeperNetwork;
  readonly deployment: Deployment;
  readonly publicClient: PublicClient;
  /** Required only when live. */
  readonly walletClient?: WalletClient;
  readonly account: Account;
  readonly limits?: KeeperLimits;
  readonly inventory?: Readonly<Record<string, InventoryRule>>;
  readonly log: Logger;
}

export interface CycleResult {
  readonly plan: CyclePlan;
  readonly sent: readonly (SentTrade & { pool: string })[];
  readonly failed: readonly { pool: string; error: string }[];
}

export const KILL_SWITCH_ENV = "KEEPER_DISABLED";

export function killSwitchOn(env: Record<string, string | undefined>): boolean {
  const v = env[KILL_SWITCH_ENV]?.trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

export async function runCycle(ctx: CycleContext, opts: { live: boolean }): Promise<CycleResult> {
  const limits = ctx.limits ?? DEFAULT_LIMITS;
  const { publicClient: client, deployment: d, log } = ctx;
  const wrapped = d.tokens.find((t) => t.role === "wrappedNative");
  if (!wrapped) throw new Error("deployment has no wrapped native token");

  const block = await client.getBlock();
  const nowSec = Number(block.timestamp);
  const [prices, pools, balances, gasPriceWei] = await Promise.all([
    readMarketPrices(client, d, ctx.net, nowSec, limits.stalenessSec),
    readPools(client, d),
    readBalances(client, d, ctx.account.address),
    client.getGasPrice(),
  ]);
  const plan = planCycle({
    pools,
    prices,
    balances,
    gasPriceWei,
    wrappedNativeSymbol: wrapped.symbol,
    limits,
    ...(ctx.inventory ? { inventory: ctx.inventory } : {}),
  });

  log.event("cycle", {
    chainId: ctx.net.chainId,
    block: block.number,
    mode: opts.live ? "live" : "dry-run",
    keeper: ctx.account.address,
    gasPriceWei,
  });
  for (const [symbol, p] of prices) {
    if (!p.ok) log.event("price-missing", { symbol, reason: p.reason });
  }
  for (const w of plan.warnings) log.event("inventory-warning", { message: w });
  log.line(planTable(plan));

  const sent: (SentTrade & { pool: string })[] = [];
  const failed: { pool: string; error: string }[] = [];
  for (const p of plan.pools) {
    const a = p.action;
    const base = {
      pool: p.pool.label,
      poolPrice: p.poolPrice,
      marketPrice: p.marketPrice,
      deviationPct: p.deviationPct,
    };
    if (a.kind === "skip") {
      log.event("skip", { ...base, code: a.code, reason: a.reason });
      continue;
    }
    const tradeData = {
      ...base,
      sell: a.sell.symbol,
      buy: a.buy.symbol,
      amountIn: a.amountIn,
      expectedOut: a.expectedOut,
      tradeUsd: a.tradeUsd,
      targetDeviationPct: a.targetDeviationPct,
      cappedBy: a.cappedBy,
    };
    if (!opts.live) {
      log.event("dry-run-trade", tradeData);
      continue;
    }
    if (!ctx.walletClient) throw new Error("live mode needs a wallet client");
    try {
      const r = await sendTrade(client, ctx.walletClient, ctx.account, d, a, {
        slippageBps: limits.slippageBps,
        deadlineSec: limits.deadlineSec,
      });
      sent.push({ ...r, pool: p.pool.label });
      log.event(r.status === "success" ? "trade" : "trade-reverted", {
        ...tradeData,
        hash: r.hash,
        approveHash: r.approveHash,
        gasUsed: r.gasUsed,
      });
    } catch (e) {
      failed.push({ pool: p.pool.label, error: shortError(e) });
      log.event("trade-failed", { ...tradeData, error: shortError(e) });
    }
  }
  log.event("cycle-done", { trades: plan.trades, sent: sent.length, failed: failed.length });
  return { plan, sent, failed };
}
