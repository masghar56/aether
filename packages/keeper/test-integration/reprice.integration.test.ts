/**
 * The one-time reprice against real contracts on a local node, with mock feeds at today's Sepolia
 * prices (pools are seeded at BTC $95,000 / ETH $3,000 / LINK $18, so ~50% off). Runs inside
 * evm_snapshot / evm_revert: the keeper file sees the deployed state whatever the order.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { Abi, Address, Hex, PublicClient, WalletClient } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { deploymentSchema, type Deployment } from "@aether/contracts/config/deployment";
import "./providedContext";
import { DEFAULT_LIMITS } from "../src/config";
import {
  clients,
  HARDHAT_MNEMONIC,
  keeperAccount,
  readPools,
  resolveNetwork,
  type KeeperNetwork,
} from "../src/chain";
import { runCycle } from "../src/keeper";
import { memoryLogger } from "../src/log";
import { planReprice, runReprice } from "../src/reprice";

const DEPLOYER = mnemonicToAccount(HARDHAT_MNEMONIC, { addressIndex: 0 });
let d: Deployment;
let net: KeeperNetwork;
let pub: PublicClient;
let wallet: WalletClient;
let snapshot: Hex;

async function deployMock(abi: Abi, description: string, usd: number): Promise<Address> {
  const hash = await wallet.deployContract({
    abi,
    bytecode: inject("mockBytecode") as Hex,
    args: [8, description, BigInt(Math.round(usd * 1e8))],
    account: DEPLOYER,
    chain: wallet.chain,
  });
  const r = await pub.waitForTransactionReceipt({ hash });
  if (!r.contractAddress) throw new Error("mock deploy: no address");
  return r.contractAddress;
}

beforeAll(async () => {
  d = deploymentSchema.parse(JSON.parse(inject("deploymentJson")));
  const env = { LOCALHOST_RPC_URL: inject("rpcUrl") };
  ({ publicClient: pub, walletClient: wallet } = clients(
    resolveNetwork("local", env),
    DEPLOYER,
  ) as {
    publicClient: PublicClient;
    walletClient: WalletClient;
  });
  snapshot = (await pub.request({ method: "evm_snapshot" as never })) as Hex;
  const abi = JSON.parse(inject("mockAbi")) as Abi;
  net = resolveNetwork("local", env, {
    BTC: await deployMock(abi, "BTC / USD", 47_900.279),
    ETH: await deployMock(abi, "ETH / USD", 1_475.15),
    LINK: await deployMock(abi, "LINK / USD", 7.23),
  });
  ({ walletClient: wallet } = clients(net, DEPLOYER) as { walletClient: WalletClient });
});

afterAll(async () => {
  await pub.request({ method: "evm_revert" as never, params: [snapshot] as never });
});

describe("one-time reprice", () => {
  it("dry run: shows every pool's before/after and the amounts, sends nothing", async () => {
    const nonce = await pub.getTransactionCount({ address: DEPLOYER.address });
    const log = memoryLogger();
    const r = await runReprice(
      { net, deployment: d, publicClient: pub, trader: DEPLOYER, log },
      { send: false },
    );
    expect(await pub.getTransactionCount({ address: DEPLOYER.address })).toBe(nonce);
    const traded = r.plan.pools.filter((p) => p.action.kind === "trade").map((p) => p.pool.label);
    expect(traded.sort()).toEqual(["LINK/WETH", "WBTC/USDC", "WETH/AETH", "WETH/USDC"].sort());
    // Stable and AETH/USDC pools were seeded at the market already.
    for (const label of ["USDC/USDT", "USDC/DAI", "AETH/USDC"]) {
      expect(r.plan.pools.find((p) => p.pool.label === label)?.action.kind).toBe("skip");
    }
    expect(r.needs.find((n) => n.symbol === "WBTC")?.shortfall).toBeGreaterThan(0n);
    expect(log.lines.join("\n")).toMatch(/WBTC\/USDC .*sell .* WBTC/);
  });

  it("live: mints what it needs, one trade per pool, every priced pool lands on the market", async () => {
    const r = await runReprice(
      {
        net,
        deployment: d,
        publicClient: pub,
        walletClient: wallet,
        trader: DEPLOYER,
        log: memoryLogger(),
      },
      { send: true },
    );
    expect(r.failed).toEqual([]);
    expect(r.sent).toHaveLength(4);
    const block = await pub.getBlock();
    const { readMarketPrices } = await import("../src/chain");
    const prices = await readMarketPrices(pub, d, net, Number(block.timestamp), 7200);
    const after = planReprice(await readPools(pub, d), prices);
    for (const p of after.pools) {
      expect(p.action.kind).toBe("skip");
      if (p.deviationBeforePct !== undefined)
        expect(Math.abs(p.deviationBeforePct)).toBeLessThan(0.01);
    }
  });

  it("afterwards the keeper's normal cycle has nothing to correct", async () => {
    const keeper = keeperAccount(net, {});
    const r = await runCycle(
      {
        net,
        deployment: d,
        publicClient: pub,
        account: keeper,
        limits: DEFAULT_LIMITS,
        log: memoryLogger(),
      },
      { live: false },
    );
    expect(r.plan.trades).toBe(0);
    for (const p of r.plan.pools) {
      if (p.action.kind === "skip" && p.action.code !== "noPrice")
        expect(p.action.code).toBe("inBand");
    }
  });
});
