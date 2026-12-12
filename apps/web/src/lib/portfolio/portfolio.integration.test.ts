/**
 * Portfolio + analytics against the REAL deployment on the local node. Account #9 holds tokens,
 * wallet LP and staked LP; then the real seed-trades script runs against the node and analytics
 * reads the Swap events it produced.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, inject, it } from "vitest";
import { defineChain, formatUnits, parseUnits, type Address, type Hash } from "viem";
import { createConfig, http, type Config } from "wagmi";
import { connect, getBalance, readContract, writeContract } from "wagmi/actions";
import { mock } from "wagmi/connectors";
import { deploymentSchema, type Deployment } from "@aether/contracts/config/deployment";
import { aetherPairAbi, testTokenAbi } from "@/generated/abis";
import "@/test/integration/providedContext";
import { protocolStats, recentSwapRows, type FeedPair } from "@/lib/analytics/analytics";
import { sendFarmWrite } from "@/lib/farms/actions";
import { sendAddLiquidity } from "@/lib/liquidity/actions";
import { buildAddLiquidityCall } from "@/lib/liquidity/calls";
import { scanPoolLogs } from "@/lib/pools/scan";
import { fetchPoolsSnapshot } from "@/lib/pools/snapshot";
import { sendApprove, waitForTx } from "@/lib/swap/execute";
import { deadlineFromNow } from "@/lib/swap/swapCall";
import { readChainPortfolio } from "./read";
import { derivePrices } from "./valuation";

const CHAIN_ID = 31337;
const USER = "0xa0Ee7A142d267C1f36714E4a8F75612F20a79720" as Address; // dev account #9
const CONTRACTS_DIR = fileURLToPath(new URL("../../../../../packages/contracts/", import.meta.url));
let d: Deployment;
let config: Config;

const token = (sym: string) => {
  const t = d.tokens.find((x) => x.symbol === sym);
  if (!t) throw new Error(sym);
  return t;
};
const mined = async (hash: Hash) => {
  const r = await waitForTx(config, { chainId: CHAIN_ID, hash });
  expect(r.status).toBe("success");
  return r;
};
const rpc = async (method: string, params: unknown[] = []) => {
  const r = await fetch(inject("rpcUrl"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return ((await r.json()) as { result: unknown }).result;
};

beforeAll(async () => {
  d = deploymentSchema.parse(JSON.parse(inject("deploymentJson")));
  const chain = defineChain({
    id: CHAIN_ID,
    name: "Hardhat",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [inject("rpcUrl")] } },
  });
  config = createConfig({
    chains: [chain],
    connectors: [mock({ accounts: [USER] })],
    transports: { [CHAIN_ID]: http(inject("rpcUrl"), { batch: true }) },
    storage: null,
  });
  const c = config.connectors[0];
  if (!c) throw new Error("no connector");
  await connect(config, { connector: c });
});

describe("portfolio (account #9)", () => {
  it("tokens + wallet LP + staked LP + pending rewards add up to the right total", async () => {
    for (const sym of ["USDC", "USDT", "DAI"])
      await mined(
        await writeContract(config, {
          chainId: CHAIN_ID,
          address: token(sym).address,
          abi: testTokenAbi,
          functionName: "faucet",
          account: USER,
        }),
      );
    const amt = parseUnits("500", 6);
    for (const sym of ["USDC", "USDT"])
      await mined(
        await sendApprove(config, {
          chainId: CHAIN_ID,
          token: token(sym).address,
          spender: d.contracts.router,
          amount: amt,
          kind: "exact",
          account: USER,
        }),
      );
    const call = buildAddLiquidityCall({
      a: { address: token("USDC").address, amount: amt },
      b: { address: token("USDT").address, amount: amt },
      slippageBps: 100,
      recipient: USER,
      deadline: deadlineFromNow(20),
    });
    await mined(
      await sendAddLiquidity(config, {
        chainId: CHAIN_ID,
        router: d.contracts.router,
        account: USER,
        call,
      }),
    );
    const pair = d.pairs.find((p) => p.label === "USDC/USDT");
    if (!pair) throw new Error("pair");
    const lp = await readContract(config, {
      chainId: CHAIN_ID,
      address: pair.address,
      abi: aetherPairAbi,
      functionName: "balanceOf",
      args: [USER],
    });
    const half = lp / 2n;
    await mined(
      await sendApprove(config, {
        chainId: CHAIN_ID,
        token: pair.address,
        spender: d.contracts.farm,
        amount: half,
        kind: "exact",
        account: USER,
      }),
    );
    await mined(
      await sendFarmWrite(config, {
        chainId: CHAIN_ID,
        farm: d.contracts.farm,
        account: USER,
        write: { fn: "deposit", pid: pair.pid, amount: half },
      }),
    );
    await rpc("hardhat_mine", ["0x5"]);

    const p = await readChainPortfolio(config, { chainId: CHAIN_ID, deployment: d, account: USER });

    // Independent expectation from raw chain reads.
    const snap = await fetchPoolsSnapshot(config, { chainId: CHAIN_ID, deployment: d });
    const prices = derivePrices({
      pools: snap.rows,
      decimals: new Map(d.tokens.map((t) => [t.address.toLowerCase(), t.decimals])),
      usdc: token("USDC").address,
    });
    const px = (a: string) => prices.get(a.toLowerCase()) ?? NaN;
    const eth = await getBalance(config, { chainId: CHAIN_ID, address: USER });
    const tokensUsd =
      Number(formatUnits(eth.value, 18)) * px(d.contracts.weth) +
      500 * px(token("USDC").address) +
      500 * px(token("USDT").address) +
      1000 * px(token("DAI").address);
    // Relative check: the dev account holds ~10,000 ETH (~$30M), and the two reads (ours and the
    // portfolio's) aren't pinned to one block, so a stray tx from an earlier file between them
    // could move the last few cents. 1e-6 still catches any real valuation error.
    expect(Math.abs(p.totals.tokens - tokensUsd) / tokensUsd).toBeLessThan(1e-6);

    const pos = p.positions.find((x) => x.label === "USDC/USDT");
    expect(pos).toBeDefined();
    expect(pos?.walletLp).toBe(lp - half);
    expect(pos?.stakedLp).toBe(half);
    // $500 + $500 of stablecoins went in: the position is worth ~$1000, half staked.
    expect(pos?.value).toBeGreaterThan(990);
    expect(pos?.value).toBeLessThan(1010);
    expect(pos?.stakedValue).toBeCloseTo(pos?.walletValue ?? 0, 0);
    expect(pos?.pending).toBeGreaterThan(0n);
    expect(p.totals.rewards).toBeGreaterThan(0);
    expect(p.totals.total).toBeCloseTo(p.totals.tokens + p.totals.lp + p.totals.rewards, 6);
    expect(p.totals.lp).toBeCloseTo(pos?.value ?? 0, 6);
  });
});

describe("analytics after seed-trades", () => {
  it("reads the real Swap events seed-trades produced", async () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "aether-seed-"));
    fs.writeFileSync(path.join(out, "31337.json"), inject("deploymentJson"));
    const COUNT = 6;
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          "-r",
          "ts-node/register/transpile-only",
          "scripts/seed-trades.ts",
          "--count",
          String(COUNT),
          "--delay",
          "0",
          "--seed",
          "42",
          "--out",
          out,
        ],
        {
          cwd: CONTRACTS_DIR,
          env: {
            ...process.env,
            HARDHAT_NETWORK: "localhost",
            LOCALHOST_RPC_URL: inject("rpcUrl"),
          },
        },
      );
      let log = "";
      child.stdout.on("data", (b: Buffer) => (log += b.toString()));
      child.stderr.on("data", (b: Buffer) => (log += b.toString()));
      child.on("exit", (code) =>
        code === 0 ? resolve() : reject(new Error(`seed-trades exited ${code}:\n${log}`)),
      );
    });
    const after = deploymentSchema.parse(
      JSON.parse(fs.readFileSync(path.join(out, "31337.json"), "utf8")),
    );
    const run = after.seedTrades.at(-1);
    expect(run?.executed).toBeGreaterThan(0);
    if (!run) throw new Error("no seed run recorded");

    const scan = await scanPoolLogs(config, {
      chainId: CHAIN_ID,
      factory: d.contracts.factory,
      pairs: d.pairs.map((p) => p.address),
      fromBlock: d.logScanFromBlock,
      useCache: false,
    });
    const seeded = scan.swaps.filter((s) => s.block >= run.fromBlock && s.block <= run.toBlock);
    // Each executed trade is one tx with ≥ 1 Swap event (multi-hop = more events, same tx).
    expect(new Set(seeded.map((s) => s.tx)).size).toBe(run.executed);
    const deployer = d.deployer.toLowerCase();
    expect(seeded.every((s) => s.trader === deployer)).toBe(true);

    const tok = new Map(d.tokens.map((t) => [t.address.toLowerCase(), t]));
    const pairs: FeedPair[] = d.pairs.map((p) => ({
      address: p.address,
      token0: p.token0,
      token1: p.token1,
      decimals0: tok.get(p.token0.toLowerCase())?.decimals ?? 18,
      decimals1: tok.get(p.token1.toLowerCase())?.decimals ?? 18,
      label: p.label,
      symbol0: tok.get(p.token0.toLowerCase())?.symbol ?? "?",
      symbol1: tok.get(p.token1.toLowerCase())?.symbol ?? "?",
    }));
    const rows = recentSwapRows(scan.swaps, pairs, 5);
    expect(rows).toHaveLength(5);
    const top = rows[0];
    expect(top?.amountIn).toBeGreaterThan(0n);
    expect(top?.amountOut).toBeGreaterThan(0n);
    expect(top?.symbolIn).not.toBe(top?.symbolOut);
    expect(top?.trader).toBe(deployer);

    const snap = await fetchPoolsSnapshot(config, { chainId: CHAIN_ID, deployment: d });
    const prices = derivePrices({
      pools: snap.rows,
      decimals: new Map(d.tokens.map((t) => [t.address.toLowerCase(), t.decimals])),
      usdc: token("USDC").address,
    });
    const now = Math.floor(Date.now() / 1000) + 5;
    const stats = protocolStats({
      swaps: scan.swaps,
      pairs,
      prices,
      now,
      historyStart: scan.historyStart,
      tvlUsd: undefined,
    });
    expect(stats.trades24h).toBeGreaterThanOrEqual(run.executed);
    expect(stats.volume24hUsd).toBeGreaterThan(0);
    expect(stats.traders24h).toBeGreaterThanOrEqual(1);
    // The deploy is minutes old: the window says so instead of claiming a day.
    expect(stats.coverage.full).toBe(false);
    expect(stats.coverage.label).toMatch(/^last .* of data$/);
  });
});
