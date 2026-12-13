/**
 * Real keeper cycles against real contracts on a local node, with mock Chainlink aggregators we
 * control. The keeper is funded by the real fund script (owner mint from the deployer, #0) and
 * trades from its own account (#19).
 */
import { beforeAll, describe, expect, inject, it } from "vitest";
import {
  parseUnits,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { deploymentSchema, type Deployment } from "@aether/contracts/config/deployment";
import { KEEPER_ADDRESSES } from "@aether/contracts/config/market";
import "./providedContext";
import { DEFAULT_LIMITS, type InventoryRule, type KeeperLimits } from "../src/config";
import {
  clients,
  HARDHAT_MNEMONIC,
  keeperAccount,
  pairAbi,
  resolveNetwork,
  type KeeperNetwork,
} from "../src/chain";
import { fundKeeper } from "../src/fund";
import { runCycle, type CycleResult } from "../src/keeper";
import { memoryLogger } from "../src/log";

const DEPLOYER = mnemonicToAccount(HARDHAT_MNEMONIC, { addressIndex: 0 });
const LIMITS: KeeperLimits = {
  ...DEFAULT_LIMITS,
  maxTradeUsd: 1_000_000,
  maxNativeSpendPerCycle: "1",
};
const INVENTORY: Record<string, InventoryRule> = {
  native: { target: "5", floor: "0.1" },
  USDC: { target: "3000000", floor: "100" },
  USDT: { target: "100000", floor: "100" },
  DAI: { target: "100000", floor: "100" },
  WBTC: { target: "50", floor: "0.01" },
  LINK: { target: "100000", floor: "10" },
  AETH: { target: "100000", floor: "100" },
};

let d: Deployment;
let net: KeeperNetwork;
let pub: PublicClient;
let deployerWallet: WalletClient;
let keeperWallet: WalletClient;
let mockAbi: Abi;
const feeds: Record<"ETH" | "BTC" | "LINK", Address> = {} as Record<
  "ETH" | "BTC" | "LINK",
  Address
>;

/** 8-decimal answer for a USD price. */
const answer = (usd: number) => BigInt(Math.round(usd * 1e8));

async function deployMock(description: string, usd: number): Promise<Address> {
  const hash = await deployerWallet.deployContract({
    abi: mockAbi,
    bytecode: inject("mockBytecode") as Hex,
    args: [8, description, answer(usd)],
    account: DEPLOYER,
    chain: deployerWallet.chain,
  });
  const r = await pub.waitForTransactionReceipt({ hash });
  if (!r.contractAddress) throw new Error("mock deploy: no address");
  return r.contractAddress;
}

async function setPrice(feed: Address, usd: number) {
  const hash = await deployerWallet.writeContract({
    address: feed,
    abi: mockAbi,
    functionName: "setAnswer",
    args: [answer(usd)],
    account: DEPLOYER,
    chain: deployerWallet.chain,
  });
  await pub.waitForTransactionReceipt({ hash });
}

const btcPair = () => {
  const p = d.pairs.find((x) => x.label === "WBTC/USDC");
  if (!p) throw new Error("no WBTC/USDC pair");
  return p;
};

/** WBTC price in USDC, from the pair's reserves. */
async function poolBtcPrice(): Promise<number> {
  const p = btcPair();
  const [r0, r1] = await pub.readContract({
    address: p.address,
    abi: pairAbi,
    functionName: "getReserves",
  });
  const usdc = d.tokens.find((t) => t.symbol === "USDC");
  const wbtcIs0 = p.token0.toLowerCase() !== usdc?.address.toLowerCase();
  const wbtc = Number(wbtcIs0 ? r0 : r1) / 1e8;
  const usdcAmt = Number(wbtcIs0 ? r1 : r0) / 1e6;
  return usdcAmt / wbtc;
}

async function cycle(): Promise<CycleResult> {
  const account = keeperAccount(net, {});
  return runCycle(
    {
      net,
      deployment: d,
      publicClient: pub,
      walletClient: keeperWallet,
      account,
      limits: LIMITS,
      inventory: INVENTORY,
      log: memoryLogger(),
    },
    { live: true },
  );
}

const keeperNonce = () => pub.getTransactionCount({ address: KEEPER_ADDRESSES[31337] as Address });

beforeAll(async () => {
  d = deploymentSchema.parse(JSON.parse(inject("deploymentJson")));
  mockAbi = JSON.parse(inject("mockAbi")) as Abi;
  const env = { LOCALHOST_RPC_URL: inject("rpcUrl") };
  const bare = resolveNetwork("local", env);
  ({ publicClient: pub, walletClient: deployerWallet } = clients(bare, DEPLOYER) as {
    publicClient: PublicClient;
    walletClient: WalletClient;
  });
  // Mock feeds at the deploy's seed prices, so every pool starts at its market price.
  feeds.ETH = await deployMock("ETH / USD", 3000);
  feeds.BTC = await deployMock("BTC / USD", 95_000);
  feeds.LINK = await deployMock("LINK / USD", 18);
  net = resolveNetwork("local", env, feeds);
  const keeper = keeperAccount(net, {});
  keeperWallet = clients(net, keeper).walletClient as WalletClient;

  const funded = await fundKeeper(
    {
      net,
      deployment: d,
      publicClient: pub,
      walletClient: deployerWallet,
      deployer: DEPLOYER,
      keeper: keeper.address,
      log: memoryLogger(),
      inventory: INVENTORY,
    },
    { send: true },
  );
  expect(funded.failed).toBe(0);
});

describe("price keeper against a mock aggregator", () => {
  it("funding: owner mint + native top-up reach the targets, and a second run has nothing to do", async () => {
    const again = await fundKeeper(
      {
        net,
        deployment: d,
        publicClient: pub,
        deployer: DEPLOYER,
        keeper: keeperAccount(net, {}).address,
        log: memoryLogger(),
        inventory: INVENTORY,
      },
      { send: false },
    );
    expect(again.items.every((i) => i.amount === 0n)).toBe(true);
    expect(again.items.find((i) => i.symbol === "WBTC")?.have).toBe(parseUnits("50", 8));
  });

  it("at the seed prices every pool is inside the deadband: nothing is sent", async () => {
    const nonce = await keeperNonce();
    const r = await cycle();
    expect(r.sent).toHaveLength(0);
    expect(r.plan.pools.every((p) => p.action.kind === "skip" && p.action.code === "inBand")).toBe(
      true,
    );
    expect(await keeperNonce()).toBe(nonce);
  });

  it("market +5%: the pool moves up to the deadband edge (−0.49%) and no further", async () => {
    const market = 95_000 * 1.05;
    await setPrice(feeds.BTC, market);
    const r = await cycle();
    expect(r.failed).toEqual([]);
    expect(r.sent.map((s) => s.pool)).toEqual(["WBTC/USDC"]);
    // The planner budgets gasUnitsPerTrade (approve + swap) per trade; the real cost fits.
    for (const s of r.sent) {
      expect(s.gasUsed + s.approveGasUsed).toBeLessThan(LIMITS.gasUnitsPerTrade);
    }
    const dev = ((await poolBtcPrice()) / market - 1) * 100;
    expect(dev).toBeGreaterThan(-0.5);
    expect(dev).toBeLessThan(-0.48);
    // A second cycle finds it inside the band: no further trade.
    const nonce = await keeperNonce();
    const again = await cycle();
    expect(again.sent).toHaveLength(0);
    expect(await keeperNonce()).toBe(nonce);
  });

  it("market −5% from there: the pool moves down to the upper edge (+0.49%)", async () => {
    const market = 95_000 * 1.05 * 0.95;
    await setPrice(feeds.BTC, market);
    const r = await cycle();
    expect(r.failed).toEqual([]);
    expect(r.sent.map((s) => s.pool)).toEqual(["WBTC/USDC"]);
    const dev = ((await poolBtcPrice()) / market - 1) * 100;
    expect(dev).toBeLessThan(0.5);
    expect(dev).toBeGreaterThan(0.48);
    expect((await cycle()).sent).toHaveLength(0);
  });

  it("a market move that stays inside the deadband sends nothing", async () => {
    const pool = await poolBtcPrice();
    await setPrice(feeds.BTC, pool * 1.003); // pool −0.3% vs market
    const nonce = await keeperNonce();
    const r = await cycle();
    expect(r.sent).toHaveLength(0);
    const btc = r.plan.pools.find((p) => p.pool.label === "WBTC/USDC");
    expect(btc?.action).toMatchObject({ kind: "skip", code: "inBand" });
    expect(await keeperNonce()).toBe(nonce);
  });

  it("a stale feed is rejected: no market price, no trade", async () => {
    const block = await pub.getBlock();
    const hash = await deployerWallet.writeContract({
      address: feeds.BTC,
      abi: mockAbi,
      functionName: "setUpdatedAt",
      args: [block.timestamp - 3n * 3600n],
      account: DEPLOYER,
      chain: deployerWallet.chain,
    });
    await pub.waitForTransactionReceipt({ hash });
    const r = await cycle();
    const btc = r.plan.pools.find((p) => p.pool.label === "WBTC/USDC");
    expect(btc?.marketPrice).toBeUndefined();
    expect(btc?.action).toMatchObject({ kind: "skip", code: "noPrice" });
    expect(r.sent).toHaveLength(0);
  });
});
