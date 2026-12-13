/**
 * ONE-TIME REPRICE: moves every pool to its current market price in a single trade per pool,
 * before the keeper goes live. The keeper's per-cycle caps (trade size, trades per cycle, native
 * budget, inventory floors, profitability) do NOT apply here; slippage, deadline and simulation
 * do. After this, the keeper's small limits only ever correct genuine drift.
 *
 *   pnpm keeper reprice [--chain sepolia|local] [--feeds ETH=0x..,BTC=0x..] [--yes]
 *
 * Dry run unless --yes: per pool, the price before and after, the trade, and in total the
 * tokens it would mint and the native it would spend. It trades from the DEPLOYER (PRIVATE_KEY;
 * locally Hardhat #0), which owns the TestTokens: each token it sells is owner-minted to itself
 * first (only what its balance doesn't cover). The wrapped native is paid in native via the
 * router's ETH functions, from the deployer's balance (it isn't mintable).
 *
 * Never run it while anything else sends from the deployer (seed-trades, a deploy): nonces.
 */
import {
  formatUnits,
  type Account,
  type Address,
  type PublicClient,
  type WalletClient,
} from "viem";
import { mnemonicToAccount, privateKeyToAccount } from "viem/accounts";
import type { Deployment } from "@aether/contracts/config/deployment";
import { MARKET } from "@aether/contracts/config/market";
import { DEFAULT_LIMITS } from "./config";
import {
  clients,
  erc20Abi,
  HARDHAT_MNEMONIC,
  readBalances,
  readMarketPrices,
  readPools,
  requireKey,
  resolveNetwork,
  sendTrade,
  shortError,
  type KeeperNetwork,
  type NetworkKey,
} from "./chain";
import { loadRootEnv, parseFeeds } from "./cli";
import { DEFAULT_DEPLOYMENTS_DIR, parseArgs, readDeployment } from "./deployment";
import { consoleLogger, type Logger } from "./log";
import { amountOut, deviationPpm, inputToReachPrice, marketRatio, usdValue18 } from "./math";
import type { MarketPrice, PlannedTrade, PoolState, TokenInfo } from "./plan";

/** Pools already within this of the market are left alone (rounding, not drift). */
export const REPRICE_MIN_DEVIATION_PCT = 0.01;

const num = (v: bigint, decimals: number) => Number(v) / 10 ** decimals;

export interface RepricePool {
  readonly pool: PoolState;
  readonly base: string;
  readonly quote: string;
  /** Base in quote, whole units. */
  readonly before: number;
  readonly market: number | undefined;
  readonly deviationBeforePct: number | undefined;
  /** Price and deviation the trade lands at (from the exact output, before it's sent). */
  readonly after: number | undefined;
  readonly deviationAfterPct: number | undefined;
  readonly action:
    | { readonly kind: "trade"; readonly trade: PlannedTrade }
    | { readonly kind: "skip"; readonly reason: string };
}

export interface RepricePlan {
  readonly pools: readonly RepricePool[];
  /** Total input per sold token symbol (the wrapped native: native), raw. */
  readonly sells: ReadonlyMap<string, { readonly token: TokenInfo; readonly amount: bigint }>;
}

function baseQuote(pool: PoolState): [TokenInfo, TokenInfo] {
  const [b = "", q = ""] = pool.label.split("/");
  const bySym = (s: string) => (pool.token0.symbol === s ? pool.token0 : pool.token1);
  return pool.token0.symbol === b || pool.token1.symbol === b
    ? [bySym(b), bySym(q)]
    : [pool.token0, pool.token1];
}

/** Base in quote from reserves (whole units). */
function priceOf(base: TokenInfo, pool: PoolState, r0: bigint, r1: bigint): number {
  const p01 = num(r1, pool.token1.decimals) / num(r0, pool.token0.decimals);
  return base.address === pool.token0.address ? p01 : 1 / p01;
}

/**
 * PURE. The single trade per pool that lands it on the market price (the exact closed-form
 * input, no deadband, no caps). Pools without both market prices, or already within
 * REPRICE_MIN_DEVIATION_PCT, are skipped with the reason.
 */
export function planReprice(
  pools: readonly PoolState[],
  prices: ReadonlyMap<string, MarketPrice>,
): RepricePlan {
  const sells = new Map<string, { token: TokenInfo; amount: bigint }>();
  const out = pools.map((pool): RepricePool => {
    const [base, quote] = baseQuote(pool);
    const before = priceOf(base, pool, pool.reserve0, pool.reserve1);
    const p0 = prices.get(pool.token0.symbol);
    const p1 = prices.get(pool.token1.symbol);
    const common = { pool, base: base.symbol, quote: quote.symbol, before };
    const none = {
      market: undefined,
      deviationBeforePct: undefined,
      after: undefined,
      deviationAfterPct: undefined,
    };
    if (!p0?.ok || !p1?.ok) {
      const reason = [p0, p1].map((p) => (p && !p.ok ? p.reason : undefined)).find(Boolean);
      return { ...common, ...none, action: { kind: "skip", reason: reason ?? "no market price" } };
    }
    if (pool.reserve0 === 0n || pool.reserve1 === 0n) {
      return { ...common, ...none, action: { kind: "skip", reason: "empty pool" } };
    }
    // Market price of token0 in token1 (raw units), as the ratio pNum/pDen.
    const { pNum, pDen } = marketRatio(
      p0.usd18,
      pool.token0.decimals,
      p1.usd18,
      pool.token1.decimals,
    );
    const market01 = Number(p0.usd18) / Number(p1.usd18);
    const market = base.address === pool.token0.address ? market01 : 1 / market01;
    const devPpm = deviationPpm(pool.reserve0, pool.reserve1, pNum, pDen);
    const deviationBeforePct = (before / market - 1) * 100;
    if (Math.abs(Number(devPpm)) / 1e4 < REPRICE_MIN_DEVIATION_PCT) {
      return {
        ...common,
        market,
        deviationBeforePct,
        after: before,
        deviationAfterPct: deviationBeforePct,
        action: { kind: "skip", reason: `already within ${REPRICE_MIN_DEVIATION_PCT}%` },
      };
    }
    // devPpm > 0: token0 is dear in the pool → sell token0 until reserve1/reserve0 = pNum/pDen.
    const sell0 = devPpm > 0n;
    const [sell, buy, rIn, rOut] = sell0
      ? [pool.token0, pool.token1, pool.reserve0, pool.reserve1]
      : [pool.token1, pool.token0, pool.reserve1, pool.reserve0];
    const amountIn = sell0
      ? inputToReachPrice(pool.reserve0, pool.reserve1, pNum, pDen)
      : inputToReachPrice(pool.reserve1, pool.reserve0, pDen, pNum);
    const expectedOut = amountOut(amountIn, rIn, rOut);
    const [n0, n1] = sell0
      ? [pool.reserve0 + amountIn, pool.reserve1 - expectedOut]
      : [pool.reserve0 - expectedOut, pool.reserve1 + amountIn];
    const after = priceOf(base, pool, n0, n1);
    const sellPrice = sell0 ? p0.usd18 : p1.usd18;
    const trade: PlannedTrade = {
      kind: "trade",
      sell,
      buy,
      amountIn,
      expectedOut,
      tradeUsd: Number(usdValue18(amountIn, sell.decimals, sellPrice)) / 1e18,
      targetDeviationPct: 0,
      cappedBy: [],
      requiredDeviationPct: 0,
    };
    const prev = sells.get(sell.symbol);
    sells.set(sell.symbol, { token: sell, amount: (prev?.amount ?? 0n) + amountIn });
    return {
      ...common,
      market,
      deviationBeforePct,
      after,
      deviationAfterPct: (after / market - 1) * 100,
      action: { kind: "trade", trade },
    };
  });
  return { pools: out, sells };
}

const fmtPrice = (x: number | undefined) =>
  x === undefined || !Number.isFinite(x)
    ? "—"
    : x >= 1000
      ? x.toLocaleString("en-US", { maximumFractionDigits: 2 })
      : x.toPrecision(6);
const fmtPct = (x: number | undefined) =>
  x === undefined ? "—" : `${x > 0 ? "+" : ""}${x.toFixed(x !== 0 && Math.abs(x) < 0.01 ? 4 : 2)}%`;

export function repriceTable(plan: RepricePlan): string {
  const rows = plan.pools.map((p) => [
    p.pool.label,
    fmtPrice(p.before),
    fmtPrice(p.market),
    fmtPct(p.deviationBeforePct),
    p.action.kind === "trade"
      ? `sell ${formatUnits(p.action.trade.amountIn, p.action.trade.sell.decimals)} ${p.action.trade.sell.symbol} → ~${formatUnits(p.action.trade.expectedOut, p.action.trade.buy.decimals)} ${p.action.trade.buy.symbol}`
      : `skip: ${p.action.reason}`,
    fmtPrice(p.after),
    fmtPct(p.deviationAfterPct),
  ]);
  const head = ["pool", "price before", "market", "deviation", "trade", "price after", "after"];
  const w = head.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
  const line = (r: string[]) =>
    r
      .map((c, i) => c.padEnd(w[i] ?? 0))
      .join("  ")
      .trimEnd();
  return [line(head), line(w.map((n) => "-".repeat(n))), ...rows.map(line)].join("\n");
}

export interface RepriceNeed {
  readonly symbol: string;
  readonly decimals: number;
  readonly native: boolean;
  /** Total the trades sell. */
  readonly required: bigint;
  readonly have: bigint;
  /** To owner-mint (tokens) or missing (native: can't be minted). */
  readonly shortfall: bigint;
}

export interface RepriceResult {
  readonly plan: RepricePlan;
  readonly needs: readonly RepriceNeed[];
  readonly sent: readonly { pool: string; hash: `0x${string}`; gasUsed: bigint }[];
  readonly failed: readonly { pool: string; error: string }[];
  /** Re-read after sending (live only). */
  readonly afterPools?: readonly PoolState[];
}

export async function runReprice(
  ctx: {
    net: KeeperNetwork;
    deployment: Deployment;
    publicClient: PublicClient;
    walletClient?: WalletClient;
    trader: Account;
    log: Logger;
    stalenessSec?: number;
    slippageBps?: bigint;
  },
  opts: { send: boolean },
): Promise<RepriceResult> {
  const { publicClient: client, deployment: d, log } = ctx;
  const block = await client.getBlock();
  const [prices, pools, balances] = await Promise.all([
    readMarketPrices(
      client,
      d,
      ctx.net,
      Number(block.timestamp),
      ctx.stalenessSec ?? MARKET.stalenessSec,
    ),
    readPools(client, d),
    readBalances(client, d, ctx.trader.address),
  ]);
  const plan = planReprice(pools, prices);
  log.line(repriceTable(plan));
  for (const p of plan.pools) {
    log.event(p.action.kind === "trade" ? "reprice-plan" : "reprice-skip", {
      pool: p.pool.label,
      before: p.before,
      market: p.market,
      deviationBeforePct: p.deviationBeforePct,
      after: p.after,
      ...(p.action.kind === "trade"
        ? {
            sell: p.action.trade.sell.symbol,
            amountIn: p.action.trade.amountIn,
            buy: p.action.trade.buy.symbol,
            expectedOut: p.action.trade.expectedOut,
            tradeUsd: p.action.trade.tradeUsd,
          }
        : { reason: p.action.reason }),
    });
  }

  // Native also pays gas: keep ~300k gas per trade (at today's price, ×2) on top of the inputs.
  const gasPrice = await client.getGasPrice();
  const trades = plan.pools.filter((p) => p.action.kind === "trade").length;
  const gasReserve = gasPrice * 2n * 300_000n * BigInt(trades + plan.sells.size);
  const needs: RepriceNeed[] = [...plan.sells.values()].map(({ token, amount }) => {
    const have = balances.get(token.symbol) ?? 0n;
    const required = token.isWrappedNative ? amount + gasReserve : amount;
    return {
      symbol: token.isWrappedNative ? `native (for ${token.symbol})` : token.symbol,
      decimals: token.decimals,
      native: token.isWrappedNative,
      required,
      have,
      shortfall: have >= required ? 0n : required - have,
    };
  });
  log.line("\nRequired from the deployer (" + ctx.trader.address + "):");
  for (const n of needs) {
    log.line(
      `  ${n.symbol.padEnd(18)} sell ${formatUnits(n.required, n.decimals)}  have ${formatUnits(n.have, n.decimals)}  ` +
        (n.shortfall === 0n
          ? "ok"
          : n.native
            ? `MISSING ${formatUnits(n.shortfall, n.decimals)} (top up from a faucet)`
            : `→ mint ${formatUnits(n.shortfall, n.decimals)}`),
    );
  }
  if (plan.sells.size === 0)
    log.line("  nothing: every priced pool is already at its market price");

  if (!opts.send) {
    log.event("reprice-dry-run", {
      trades,
      needs: needs.map((n) => ({ symbol: n.symbol, required: n.required, shortfall: n.shortfall })),
    });
    return { plan, needs, sent: [], failed: [] };
  }
  const wallet = ctx.walletClient;
  if (!wallet) throw new Error("sending needs the deployer's wallet client");
  const missingNative = needs.find((n) => n.native && n.shortfall > 0n);
  if (missingNative) {
    throw new Error(
      `Not enough native: ${formatUnits(missingNative.shortfall, 18)} short. Nothing sent.`,
    );
  }

  // Mint first (each simulated), so a mint failure stops everything before any swap.
  for (const n of needs) {
    if (n.native || n.shortfall === 0n) continue;
    const token = plan.sells.get(n.symbol)?.token;
    if (!token) continue;
    const { request } = await client.simulateContract({
      account: ctx.trader,
      address: token.address as Address,
      abi: erc20Abi,
      functionName: "mint",
      args: [ctx.trader.address, n.shortfall],
    });
    const hash = await wallet.writeContract({ ...request, chain: wallet.chain });
    const r = await client.waitForTransactionReceipt({ hash });
    if (r.status !== "success")
      throw new Error(`mint ${n.symbol} reverted (${hash}). No swap sent.`);
    log.event("reprice-minted", { symbol: n.symbol, amount: n.shortfall, hash });
  }

  const sent: { pool: string; hash: `0x${string}`; gasUsed: bigint }[] = [];
  const failed: { pool: string; error: string }[] = [];
  for (const p of plan.pools) {
    if (p.action.kind !== "trade") continue;
    try {
      // Each pool is its own pair, so earlier swaps don't move it; re-plan anyway from fresh
      // reserves in case anyone else traded since the dry-run read.
      const fresh = (await readPools(client, d)).find((x) => x.address === p.pool.address);
      const again = fresh ? planReprice([fresh], prices).pools[0] : undefined;
      if (again?.action.kind !== "trade") {
        log.event("reprice-skip", {
          pool: p.pool.label,
          reason: "already at the market on re-read",
        });
        continue;
      }
      const r = await sendTrade(client, wallet, ctx.trader, d, again.action.trade, {
        slippageBps: ctx.slippageBps ?? DEFAULT_LIMITS.slippageBps,
        deadlineSec: DEFAULT_LIMITS.deadlineSec,
      });
      if (r.status !== "success") throw new Error(`swap reverted (${r.hash})`);
      sent.push({ pool: p.pool.label, hash: r.hash, gasUsed: r.gasUsed + r.approveGasUsed });
      log.event("repriced", { pool: p.pool.label, hash: r.hash, gasUsed: r.gasUsed });
    } catch (e) {
      failed.push({ pool: p.pool.label, error: shortError(e) });
      log.event("reprice-failed", { pool: p.pool.label, error: shortError(e) });
    }
  }
  const afterPools = await readPools(client, d);
  const after = planReprice(afterPools, prices);
  log.line("\nAfter:\n" + repriceTable(after));
  return { plan, needs, sent, failed, afterPools };
}

async function main() {
  const args = parseArgs();
  loadRootEnv();
  const log = consoleLogger();
  const net = resolveNetwork(
    (args.get("chain") ?? "sepolia") as NetworkKey,
    process.env,
    parseFeeds(args.get("feeds")),
  );
  const deployment = readDeployment(
    args.get("deployments") ?? DEFAULT_DEPLOYMENTS_DIR,
    net.chainId,
  );
  const send = args.has("yes");
  // The dry run reads balances of the deployer address only; it needs no key.
  const trader: Account =
    net.key === "local"
      ? mnemonicToAccount(HARDHAT_MNEMONIC, { addressIndex: 0 })
      : send
        ? privateKeyToAccount(requireKey(process.env.PRIVATE_KEY, "PRIVATE_KEY"))
        : { address: deployment.deployer, type: "json-rpc" };
  if (trader.address.toLowerCase() !== deployment.deployer.toLowerCase()) {
    throw new Error(
      `PRIVATE_KEY is ${trader.address}, but ${net.name}'s deployer (token owner) is ${deployment.deployer}.`,
    );
  }
  const { publicClient, walletClient } = clients(net, send ? trader : undefined);
  log.line(
    `One-time reprice on ${net.name} from the deployer ${trader.address}${send ? "" : " (dry run)"}\n`,
  );
  const r = await runReprice(
    { net, deployment, publicClient, trader, log, ...(walletClient ? { walletClient } : {}) },
    { send },
  );
  if (!send) log.line("\nDry run: nothing sent. Re-run with --yes to mint and trade.");
  if (r.failed.length > 0) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((e: unknown) => {
    console.error(JSON.stringify({ event: "fatal", error: shortError(e) }));
    process.exitCode = 1;
  });
}
