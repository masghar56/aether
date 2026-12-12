/**
 * Farms against the REAL deployment on a local hardhat node (test-integration/globalSetup.ts),
 * through the same functions the hooks call. Accounts: #6 (A) and #7 (B) stake; #0 is the
 * deployer and owns MasterFarm + AETH, used only for the underfunded-farm test (which restores
 * the rate and refunds the farm afterwards).
 */
import { beforeAll, describe, expect, inject, it } from "vitest";
import { defineChain, parseUnits, type Address, type Hash } from "viem";
import { createConfig, http, type Config } from "wagmi";
import { connect, readContract, writeContract } from "wagmi/actions";
import { mock } from "wagmi/connectors";
import { deploymentSchema, type Deployment } from "@aether/contracts/config/deployment";
import { aetherPairAbi, masterFarmAbi, testTokenAbi } from "@/generated/abis";
import "@/test/integration/providedContext";
import { sendAddLiquidity } from "@/lib/liquidity/actions";
import { buildAddLiquidityCall } from "@/lib/liquidity/calls";
import { fetchPoolsSnapshot } from "@/lib/pools/snapshot";
import { sendApprove, waitForTx } from "@/lib/swap/execute";
import { deadlineFromNow } from "@/lib/swap/swapCall";
import { readFarmOutcome, readFarmUser, sendFarmWrite, type FarmWrite } from "./actions";
import { farmAmount, farmRunway, userRewardPerBlock } from "./math";

const CHAIN_ID = 31337;
const A = "0x976EA74026E726554dB657fA54763abd0C3a0aa9" as Address; // dev account #6
const B = "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955" as Address; // #7
const OWNER = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" as Address; // #0, deployer
let d: Deployment;
const cfg: Record<"A" | "B" | "OWNER", Config> = {} as never;

const PAIR_LABEL = "USDC/USDT";
const pair = () => {
  const p = d.pairs.find((x) => x.label === PAIR_LABEL);
  if (!p) throw new Error(PAIR_LABEL);
  return p;
};
const token = (sym: string) => {
  const t = d.tokens.find((x) => x.symbol === sym);
  if (!t) throw new Error(sym);
  return t;
};
const aeth = () => token("AETH").address;

function makeConfig(account: Address) {
  const chain = defineChain({
    id: CHAIN_ID,
    name: "Hardhat",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [inject("rpcUrl")] } },
  });
  return createConfig({
    chains: [chain],
    connectors: [mock({ accounts: [account] })],
    transports: { [CHAIN_ID]: http(inject("rpcUrl"), { batch: true }) },
    storage: null,
  });
}

async function rpc(method: string, params: unknown[] = []): Promise<unknown> {
  const r = await fetch(inject("rpcUrl"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await r.json()) as { result?: unknown; error?: { message: string } };
  if (body.error) throw new Error(body.error.message);
  return body.result;
}
const mine = (n: number) => rpc("hardhat_mine", [`0x${n.toString(16)}`]);

const mined = async (c: Config, hash: Hash) => {
  const r = await waitForTx(c, { chainId: CHAIN_ID, hash });
  expect(r.status).toBe("success");
  return r;
};
const balanceOf = (tokenAddr: Address, who: Address) =>
  readContract(cfg.A, {
    chainId: CHAIN_ID,
    address: tokenAddr,
    abi: testTokenAbi,
    functionName: "balanceOf",
    args: [who],
  });
const userOf = async (who: Address) => {
  const rows = await readFarmUser(cfg.A, { chainId: CHAIN_ID, deployment: d, account: who });
  const row = rows.find((r) => r.pid === pair().pid);
  if (!row) throw new Error("no farm row");
  return row;
};
const farmWrite = async (who: "A" | "B" | "OWNER", account: Address, write: FarmWrite) => {
  const c = cfg[who];
  const receipt = await mined(
    c,
    await sendFarmWrite(c, { chainId: CHAIN_ID, farm: d.contracts.farm, account, write }),
  );
  return { receipt, outcome: readFarmOutcome(receipt.logs, { farm: d.contracts.farm, account }) };
};
const pidRate = async (who: Address) => {
  const s = await fetchPoolsSnapshot(cfg.A, { chainId: CHAIN_ID, deployment: d });
  const row = s.rows.find((r) => r.pid === pair().pid);
  if (!row) throw new Error("no pool row");
  const u = await userOf(who);
  return userRewardPerBlock({
    rewardPerBlock: s.rewardPerBlock,
    allocPoint: row.allocPoint,
    totalAllocPoint: s.totalAllocPoint,
    userAmount: u.staked,
    totalStaked: row.totalStaked,
  });
};

/** Faucet USDC + USDT, add USDC/USDT liquidity, return the LP balance. */
async function getLp(who: "A" | "B", account: Address) {
  const c = cfg[who];
  for (const sym of ["USDC", "USDT"]) {
    await mined(
      c,
      await writeContract(c, {
        chainId: CHAIN_ID,
        address: token(sym).address,
        abi: testTokenAbi,
        functionName: "faucet",
        account,
      }),
    );
    await mined(
      c,
      await sendApprove(c, {
        chainId: CHAIN_ID,
        token: token(sym).address,
        spender: d.contracts.router,
        amount: parseUnits("500", 6),
        kind: "exact",
        account,
      }),
    );
  }
  const amt = parseUnits("500", 6);
  const call = buildAddLiquidityCall({
    a: { address: token("USDC").address, amount: amt },
    b: { address: token("USDT").address, amount: amt },
    slippageBps: 100,
    recipient: account,
    deadline: deadlineFromNow(20),
  });
  await mined(
    c,
    await sendAddLiquidity(c, { chainId: CHAIN_ID, router: d.contracts.router, account, call }),
  );
  return readContract(c, {
    chainId: CHAIN_ID,
    address: pair().address,
    abi: aetherPairAbi,
    functionName: "balanceOf",
    args: [account],
  });
}

async function stake(who: "A" | "B", account: Address, amount: bigint) {
  const c = cfg[who];
  await mined(
    c,
    await sendApprove(c, {
      chainId: CHAIN_ID,
      token: pair().address,
      spender: d.contracts.farm,
      amount,
      kind: "exact",
      account,
    }),
  );
  return farmWrite(who, account, { fn: "deposit", pid: pair().pid, amount });
}

beforeAll(async () => {
  d = deploymentSchema.parse(JSON.parse(inject("deploymentJson")));
  cfg.A = makeConfig(A);
  cfg.B = makeConfig(B);
  cfg.OWNER = makeConfig(OWNER);
  for (const c of Object.values(cfg)) {
    const connector = c.connectors[0];
    if (!connector) throw new Error("no connector");
    await connect(c, { connector });
  }
});

describe("farm lifecycle (account #6)", () => {
  let lp = 0n;

  it("approve + stake with MAX = the exact LP balance", async () => {
    lp = await getLp("A", A);
    expect(lp).toBeGreaterThan(0n);
    const before = await userOf(A);
    expect(before.allowance).toBe(0n);
    const amount = farmAmount({ input: "ignored", isMax: true, balance: before.walletLp });
    expect(amount).toBe(lp);
    await stake("A", A, lp);
    const after = await userOf(A);
    expect(after.staked).toBe(lp);
    expect(after.walletLp).toBe(0n); // no dust left in the wallet
    expect(after.allowance).toBe(0n); // exact approval fully used
  });

  it("pending accrues by the expected rate over mined blocks", async () => {
    const rate = await pidRate(A);
    expect(rate).toBeGreaterThan(0n);
    const p0 = (await userOf(A)).pending;
    await mine(10);
    const p1 = (await userOf(A)).pending;
    // Rounding in accRewardPerShare: within a few wei per block.
    expect(p1 - p0).toBeGreaterThanOrEqual(rate * 10n - 20n);
    expect(p1 - p0).toBeLessThanOrEqual(rate * 10n + 20n);
  });

  it("harvest pays the accrued amount (pending + the harvest block)", async () => {
    const rate = await pidRate(A);
    const pending = (await userOf(A)).pending;
    const aethBefore = await balanceOf(aeth(), A);
    const { outcome } = await farmWrite("A", A, { fn: "harvest", pid: pair().pid });
    const received = (await balanceOf(aeth(), A)) - aethBefore;
    expect(outcome.shortfall).toBeUndefined();
    expect(outcome.paid).toBe(received);
    expect(received).toBeGreaterThanOrEqual(pending + rate - 2n);
    expect(received).toBeLessThanOrEqual(pending + rate + 2n);
    expect((await userOf(A)).pending).toBe(0n);
  });

  it("unstake returns the LP and pays the rewards accrued since", async () => {
    await mine(5);
    const aethBefore = await balanceOf(aeth(), A);
    const { outcome } = await farmWrite("A", A, {
      fn: "withdraw",
      pid: pair().pid,
      amount: lp,
    });
    const after = await userOf(A);
    expect(after.staked).toBe(0n);
    expect(after.walletLp).toBe(lp);
    expect(outcome.paid).toBeGreaterThan(0n);
    expect((await balanceOf(aeth(), A)) - aethBefore).toBe(outcome.paid);
  });

  it("withdrawing more than staked is refused by the simulation", async () => {
    await expect(
      sendFarmWrite(cfg.A, {
        chainId: CHAIN_ID,
        farm: d.contracts.farm,
        account: A,
        write: { fn: "withdraw", pid: pair().pid, amount: 1n },
      }),
    ).rejects.toThrow(/MasterFarm__InsufficientStake/);
  });
});

describe("emergency withdraw with two stakers", () => {
  it("forfeits the leaver's pending and leaves the other staker's accrual correct", async () => {
    const lpA = (await userOf(A)).walletLp;
    const lpB = await getLp("B", B);
    await stake("A", A, lpA);
    await stake("B", B, lpB);
    await mine(8);

    const bBefore = await userOf(B);
    expect(bBefore.pending).toBeGreaterThan(0n);
    const aShared = await pidRate(A); // A's per-block rate while B is in
    const aPendingBefore = (await userOf(A)).pending;
    const aethB = await balanceOf(aeth(), B);

    const { outcome } = await farmWrite("B", B, { fn: "emergencyWithdraw", pid: pair().pid });
    expect(outcome.emergencyAmount).toBe(lpB);
    expect(outcome.paid).toBe(0n);
    expect(await balanceOf(aeth(), B)).toBe(aethB); // nothing paid: forfeited
    const bAfter = await userOf(B);
    expect(bAfter.staked).toBe(0n);
    expect(bAfter.pending).toBe(0n);
    expect(bAfter.walletLp).toBe(lpB);

    // The exit block still accrued at the *shared* rate for A: B's forfeited share of the
    // blocks before the exit isn't handed to A retroactively (the phase-4 regression).
    const aAtExit = (await userOf(A)).pending;
    expect(aAtExit - aPendingBefore).toBeGreaterThanOrEqual(aShared - 2n);
    expect(aAtExit - aPendingBefore).toBeLessThanOrEqual(aShared + 2n);
    // From then on A earns the whole pool's rate.
    const aFull = await pidRate(A);
    expect(aFull).toBeGreaterThan(aShared);
    await mine(1);
    const aNext = (await userOf(A)).pending;
    expect(aNext - aAtExit).toBeGreaterThanOrEqual(aFull - 2n);
    expect(aNext - aAtExit).toBeLessThanOrEqual(aFull + 2n);
  });
});

describe("underfunded farm", () => {
  it("a harvest the farm can't cover pays what's there and reports a RewardShortfall", async () => {
    const farm = d.contracts.farm;
    const ownerWrite = async (
      address: Address,
      abi: typeof masterFarmAbi | typeof testTokenAbi,
      functionName: "setRewardPerBlock" | "mint",
      args: readonly unknown[],
    ) =>
      mined(
        cfg.OWNER,
        await writeContract(cfg.OWNER, {
          chainId: CHAIN_ID,
          address,
          abi,
          functionName,
          args,
          account: OWNER,
        } as Parameters<typeof writeContract>[1]),
      );
    const snap0 = await fetchPoolsSnapshot(cfg.A, { chainId: CHAIN_ID, deployment: d });
    const balance = snap0.farmBalance;
    const originalRate = snap0.rewardPerBlock;
    expect(balance).toBeGreaterThan(0n);

    // Emit 10× the whole balance per block: A (the only pid-2 staker) is owed far more than exists.
    await ownerWrite(farm, masterFarmAbi, "setRewardPerBlock", [balance * 10n]);
    try {
      await mine(3);
      const owed = (await userOf(A)).pending;
      expect(owed).toBeGreaterThan(balance);
      const runway = farmRunway({
        balance,
        rewardPerBlock: balance * 2n,
        blockTimeMs: d.params.rewardBlockTimeMs,
      });
      expect(runway.level).toBe("empty");

      const aethBefore = await balanceOf(aeth(), A);
      const { outcome } = await farmWrite("A", A, { fn: "harvest", pid: pair().pid });
      const received = (await balanceOf(aeth(), A)) - aethBefore;
      expect(outcome.shortfall).toBeDefined();
      expect(outcome.shortfall?.paid).toBe(received);
      expect(outcome.shortfall?.requested).toBeGreaterThan(received);
      expect(received).toBe(balance); // everything the farm held
      expect(await balanceOf(aeth(), farm)).toBe(0n);
      expect((await userOf(A)).pending).toBe(0n); // the rest is forfeited, not owed later
    } finally {
      // Leave the shared node as we found it for the other integration files.
      await ownerWrite(farm, masterFarmAbi, "setRewardPerBlock", [originalRate]);
      const now = await balanceOf(aeth(), farm);
      if (now < balance) await ownerWrite(aeth(), testTokenAbi, "mint", [farm, balance - now]);
    }
    expect(await balanceOf(aeth(), farm)).toBe(balance);
  });
});
