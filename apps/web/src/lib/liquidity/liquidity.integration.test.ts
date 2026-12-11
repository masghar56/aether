/**
 * Liquidity, pools and wrap against the REAL deployment on a local hardhat node (see
 * test-integration/globalSetup.ts). Same functions the hooks call. Wallet caveat as in
 * swap.integration.test.ts: wagmi's mock connector forwards to the node, which signs (including
 * the EIP-712 permit, via eth_signTypedData_v4).
 */
import { beforeAll, describe, expect, inject, it } from "vitest";
import { defineChain, parseEther, parseUnits, type Address } from "viem";
import { createConfig, http, type Config } from "wagmi";
import {
  connect,
  getBalance,
  readContract,
  readContracts,
  waitForTransactionReceipt,
  writeContract,
} from "wagmi/actions";
import { mock } from "wagmi/connectors";
import { deploymentSchema, type Deployment } from "@aether/contracts/config/deployment";
import {
  aetherFactoryAbi,
  aetherPairAbi,
  masterFarmAbi,
  testTokenAbi,
  weth9Abi,
} from "@/generated/abis";
import "@/test/integration/providedContext";
import { simulateAndSend } from "@/lib/tx";
import { readAllowance, sendApprove, sendSwap, waitForTx } from "@/lib/swap/execute";
import { buildSwapCall, deadlineFromNow } from "@/lib/swap/swapCall";
import { fetchSwapQuote } from "@/lib/swap/quote";
import { isUserRejection } from "@/lib/walletErrors";
import { buildWrapCall } from "@/lib/wrap";
import { sendWrap } from "@/lib/wrapActions";
import { fetchPoolsSnapshot } from "@/lib/pools/snapshot";
import { scanPoolLogs } from "@/lib/pools/scan";
import { aggregateActivity, coverageLabel } from "@/lib/pools/volume";
import {
  readPairState,
  readPositions,
  sendAddLiquidity,
  sendRemoveLiquidity,
  signLpPermit,
} from "./actions";
import { buildAddLiquidityCall, buildRemoveLiquidityCall } from "./calls";
import {
  deriveOtherAmount,
  liquidityForPercent,
  lpMinted,
  MINIMUM_LIQUIDITY,
  positionBreakdown,
  removalAmounts,
} from "./math";
import { minimumOut } from "@/lib/swap/slippage";

const CHAIN_ID = 31337;
const USER = "0x90F79bf6EB2c4f870365E785982E1f101E93b906" as Address; // dev account #3
const REJECTER = "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65" as Address; // #4, rejects signatures
let config: Config;
let rejectConfig: Config;
let d: Deployment;

const token = (sym: string) => {
  const t = d.tokens.find((x) => x.symbol === sym);
  if (!t) throw new Error(sym);
  return t;
};
const units = (sym: string, v: string) => parseUnits(v, token(sym).decimals);
const bal = (cfg: Config, tokenAddr: Address, who: Address) =>
  readContract(cfg, {
    chainId: CHAIN_ID,
    address: tokenAddr,
    abi: testTokenAbi,
    functionName: "balanceOf",
    args: [who],
  });
const mined = async (cfg: Config, hash: `0x${string}`) => {
  const r = await waitForTx(cfg, { chainId: CHAIN_ID, hash });
  expect(r.status).toBe("success");
  return r;
};
const approve = async (
  cfg: Config,
  account: Address,
  tokenAddr: Address,
  spender: Address,
  amount: bigint,
) =>
  mined(
    cfg,
    await sendApprove(cfg, {
      chainId: CHAIN_ID,
      token: tokenAddr,
      spender,
      amount,
      kind: "exact",
      account,
    }),
  );

function makeConfig(account: Address, rejectSignatures = false) {
  const chain = defineChain({
    id: CHAIN_ID,
    name: "Hardhat",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [inject("rpcUrl")] } },
  });
  return createConfig({
    chains: [chain],
    connectors: [
      mock({ accounts: [account], features: rejectSignatures ? { signTypedDataError: true } : {} }),
    ],
    transports: { [CHAIN_ID]: http(inject("rpcUrl"), { batch: true }) },
    storage: null,
  });
}

async function faucet(cfg: Config, account: Address, sym: string) {
  const hash = await writeContract(cfg, {
    chainId: CHAIN_ID,
    address: token(sym).address,
    abi: testTokenAbi,
    functionName: "faucet",
    account,
  });
  await waitForTransactionReceipt(cfg, { hash });
}

beforeAll(async () => {
  d = deploymentSchema.parse(JSON.parse(inject("deploymentJson")));
  config = makeConfig(USER);
  rejectConfig = makeConfig(REJECTER, true);
  for (const cfg of [config, rejectConfig]) {
    const c = cfg.connectors[0];
    if (!c) throw new Error("no connector");
    await connect(cfg, { connector: c });
  }
  for (const sym of ["USDC", "USDT", "DAI", "LINK"]) await faucet(config, USER, sym);
  for (const sym of ["USDC", "USDT"]) await faucet(rejectConfig, REJECTER, sym);
});

async function addTokenTokenLiquidity(
  cfg: Config,
  account: Address,
  a: string,
  b: string,
  amountA: bigint,
) {
  const state = await readPairState(cfg, {
    chainId: CHAIN_ID,
    factory: d.contracts.factory,
    tokenA: token(a).address,
    tokenB: token(b).address,
    account,
  });
  const amountB = deriveOtherAmount(amountA, state.reserveA, state.reserveB);
  if (amountB === undefined) throw new Error("empty pool");
  await approve(cfg, account, token(a).address, d.contracts.router, amountA);
  await approve(cfg, account, token(b).address, d.contracts.router, amountB);
  const predicted = lpMinted({ amountA, amountB, ...state });
  const call = buildAddLiquidityCall({
    a: { address: token(a).address, amount: amountA },
    b: { address: token(b).address, amount: amountB },
    slippageBps: 50,
    recipient: account,
    deadline: deadlineFromNow(20),
  });
  await mined(
    cfg,
    await sendAddLiquidity(cfg, { chainId: CHAIN_ID, router: d.contracts.router, account, call }),
  );
  return { state, amountB, predicted };
}

describe("add liquidity", () => {
  it("to an existing pair: derived amount, two approvals, LP minted exactly as predicted", async () => {
    const { state, predicted } = await addTokenTokenLiquidity(
      config,
      USER,
      "USDC",
      "USDT",
      units("USDC", "100"),
    );
    expect(state.pair).toBeDefined();
    const after = await readPairState(config, {
      chainId: CHAIN_ID,
      factory: d.contracts.factory,
      tokenA: token("USDC").address,
      tokenB: token("USDT").address,
      account: USER,
    });
    expect(after.userLp).toBe(predicted);
    expect(after.totalSupply).toBe(state.totalSupply + predicted);
  });

  it("creating a brand-new pair: the first LP sets the price; sqrt(a·b) − 1000 LP", async () => {
    const dai = token("DAI").address;
    const link = token("LINK").address;
    const before = await readPairState(config, {
      chainId: CHAIN_ID,
      factory: d.contracts.factory,
      tokenA: dai,
      tokenB: link,
    });
    expect(before.pair).toBeUndefined();
    const amountA = units("DAI", "90"); // 90 DAI : 5 LINK → LINK at $18
    const amountB = units("LINK", "5");
    await approve(config, USER, dai, d.contracts.router, amountA);
    await approve(config, USER, link, d.contracts.router, amountB);
    const call = buildAddLiquidityCall({
      a: { address: dai, amount: amountA },
      b: { address: link, amount: amountB },
      slippageBps: 50,
      recipient: USER,
      deadline: deadlineFromNow(20),
    });
    await mined(
      config,
      await sendAddLiquidity(config, {
        chainId: CHAIN_ID,
        router: d.contracts.router,
        account: USER,
        call,
      }),
    );
    const after = await readPairState(config, {
      chainId: CHAIN_ID,
      factory: d.contracts.factory,
      tokenA: dai,
      tokenB: link,
      account: USER,
    });
    expect(after.pair).toBeDefined();
    expect([after.reserveA, after.reserveB]).toEqual([amountA, amountB]);
    expect(after.userLp).toBe(
      lpMinted({ amountA, amountB, reserveA: 0n, reserveB: 0n, totalSupply: 0n }),
    );
    // The 1000 wei are locked at address(0) forever.
    expect(after.totalSupply - after.userLp).toBe(MINIMUM_LIQUIDITY);
  });
});

describe("remove liquidity", () => {
  it("via permit with no prior LP approval, removing the exact balance (MAX)", async () => {
    const pairAddr = (
      await readPairState(config, {
        chainId: CHAIN_ID,
        factory: d.contracts.factory,
        tokenA: token("USDC").address,
        tokenB: token("USDT").address,
        account: USER,
      })
    ).pair as Address;
    expect(
      await readAllowance(config, {
        chainId: CHAIN_ID,
        token: pairAddr,
        owner: USER,
        spender: d.contracts.router,
      }),
    ).toBe(0n);
    const state = await readPairState(config, {
      chainId: CHAIN_ID,
      factory: d.contracts.factory,
      tokenA: token("USDC").address,
      tokenB: token("USDT").address,
      account: USER,
    });
    const liquidity = liquidityForPercent(state.userLp, 100, true);
    const expected = removalAmounts(liquidity, state.reserveA, state.reserveB, state.totalSupply);
    const deadline = deadlineFromNow(20);
    const permit = await signLpPermit(config, {
      chainId: CHAIN_ID,
      pair: pairAddr,
      owner: USER,
      spender: d.contracts.router,
      value: liquidity,
      deadline,
    });
    const call = buildRemoveLiquidityCall({
      tokenA: token("USDC").address,
      tokenB: token("USDT").address,
      weth: d.contracts.weth,
      receiveNative: false,
      liquidity,
      minA: minimumOut(expected.amountA, 50),
      minB: minimumOut(expected.amountB, 50),
      recipient: USER,
      deadline,
      permit,
    });
    expect(call.functionName).toBe("removeLiquidityWithPermit");
    const [usdcBefore, usdtBefore] = [
      await bal(config, token("USDC").address, USER),
      await bal(config, token("USDT").address, USER),
    ];
    await mined(
      config,
      await sendRemoveLiquidity(config, {
        chainId: CHAIN_ID,
        router: d.contracts.router,
        account: USER,
        call,
      }),
    );
    expect(await bal(config, pairAddr, USER)).toBe(0n); // no dust left
    expect((await bal(config, token("USDC").address, USER)) - usdcBefore).toBe(expected.amountA);
    expect((await bal(config, token("USDT").address, USER)) - usdtBefore).toBe(expected.amountB);
  });

  it("to native ETH: addLiquidityETH, then removeLiquidityETHWithPermit pays out real ETH", async () => {
    const usdc = token("USDC").address;
    const state = await readPairState(config, {
      chainId: CHAIN_ID,
      factory: d.contracts.factory,
      tokenA: d.contracts.weth,
      tokenB: usdc,
      account: USER,
    });
    const ethIn = parseEther("0.005");
    const usdcIn = deriveOtherAmount(ethIn, state.reserveA, state.reserveB) as bigint;
    await approve(config, USER, usdc, d.contracts.router, usdcIn);
    const add = buildAddLiquidityCall({
      a: { address: undefined, amount: ethIn },
      b: { address: usdc, amount: usdcIn },
      slippageBps: 50,
      recipient: USER,
      deadline: deadlineFromNow(20),
    });
    expect(add.functionName).toBe("addLiquidityETH");
    await mined(
      config,
      await sendAddLiquidity(config, {
        chainId: CHAIN_ID,
        router: d.contracts.router,
        account: USER,
        call: add,
      }),
    );

    const s = await readPairState(config, {
      chainId: CHAIN_ID,
      factory: d.contracts.factory,
      tokenA: d.contracts.weth,
      tokenB: usdc,
      account: USER,
    });
    const liquidity = liquidityForPercent(s.userLp, 50, false);
    const out = removalAmounts(liquidity, s.reserveA, s.reserveB, s.totalSupply);
    const deadline = deadlineFromNow(20);
    const permit = await signLpPermit(config, {
      chainId: CHAIN_ID,
      pair: s.pair as Address,
      owner: USER,
      spender: d.contracts.router,
      value: liquidity,
      deadline,
    });
    const call = buildRemoveLiquidityCall({
      tokenA: d.contracts.weth,
      tokenB: usdc,
      weth: d.contracts.weth,
      receiveNative: true,
      liquidity,
      minA: minimumOut(out.amountA, 50),
      minB: minimumOut(out.amountB, 50),
      recipient: USER,
      deadline,
      permit,
    });
    expect(call.functionName).toBe("removeLiquidityETHWithPermit");
    const ethBefore = (await getBalance(config, { address: USER, chainId: CHAIN_ID })).value;
    const r = await mined(
      config,
      await sendRemoveLiquidity(config, {
        chainId: CHAIN_ID,
        router: d.contracts.router,
        account: USER,
        call,
      }),
    );
    const ethAfter = (await getBalance(config, { address: USER, chainId: CHAIN_ID })).value;
    expect(ethAfter - ethBefore + r.gasUsed * r.effectiveGasPrice).toBe(out.amountA);
  });

  it("falls back to approve + removeLiquidity when the permit signature is rejected", async () => {
    await addTokenTokenLiquidity(rejectConfig, REJECTER, "USDC", "USDT", units("USDC", "50"));
    const s = await readPairState(rejectConfig, {
      chainId: CHAIN_ID,
      factory: d.contracts.factory,
      tokenA: token("USDC").address,
      tokenB: token("USDT").address,
      account: REJECTER,
    });
    const deadline = deadlineFromNow(20);
    let error: unknown;
    try {
      await signLpPermit(rejectConfig, {
        chainId: CHAIN_ID,
        pair: s.pair as Address,
        owner: REJECTER,
        spender: d.contracts.router,
        value: s.userLp,
        deadline,
      });
    } catch (e) {
      error = e;
    }
    expect(isUserRejection(error)).toBe(true);
    // Fallback: a separate LP approval, then plain removeLiquidity.
    await approve(rejectConfig, REJECTER, s.pair as Address, d.contracts.router, s.userLp);
    const out = removalAmounts(s.userLp, s.reserveA, s.reserveB, s.totalSupply);
    const call = buildRemoveLiquidityCall({
      tokenA: token("USDC").address,
      tokenB: token("USDT").address,
      weth: d.contracts.weth,
      receiveNative: false,
      liquidity: s.userLp,
      minA: minimumOut(out.amountA, 50),
      minB: minimumOut(out.amountB, 50),
      recipient: REJECTER,
      deadline,
    });
    expect(call.functionName).toBe("removeLiquidity");
    await mined(
      rejectConfig,
      await sendRemoveLiquidity(rejectConfig, {
        chainId: CHAIN_ID,
        router: d.contracts.router,
        account: REJECTER,
        call,
      }),
    );
    expect(await bal(rejectConfig, s.pair as Address, REJECTER)).toBe(0n);
  });
});

describe("positions", () => {
  it("a partly staked position shows both the wallet part and the staked part", async () => {
    await addTokenTokenLiquidity(config, USER, "USDC", "USDT", units("USDC", "100"));
    const pair = d.pairs.find((p) => p.label === "USDC/USDT");
    if (!pair) throw new Error("no USDC/USDT");
    const lp = await bal(config, pair.address, USER);
    const stake = lp / 3n;
    await approve(config, USER, pair.address, d.contracts.farm, stake);
    await mined(
      config,
      await simulateAndSend(config, {
        chainId: CHAIN_ID,
        account: USER,
        address: d.contracts.farm,
        abi: masterFarmAbi,
        functionName: "deposit",
        args: [BigInt(pair.pid), stake],
      }),
    );
    const positions = await readPositions(config, {
      chainId: CHAIN_ID,
      deployment: d,
      account: USER,
    });
    const pos = positions.find((p) => p.pair === pair.address);
    expect(pos).toMatchObject({ walletLp: lp - stake, stakedLp: stake });
    const b = positionBreakdown({
      walletLp: pos?.walletLp ?? 0n,
      stakedLp: pos?.stakedLp ?? 0n,
      totalSupply: pos?.totalSupply ?? 0n,
      reserveA: pos?.reserve0 ?? 0n,
      reserveB: pos?.reserve1 ?? 0n,
    });
    expect(b.totalLp).toBe(lp); // nothing vanished by staking
    expect(b.sharePct).toBeGreaterThan(0);
  });
});

describe("pools table data", () => {
  it("reads real reserves and farm state, and counts a real swap from the logs", async () => {
    // A swap now, so the log scan has something recent to find.
    const usdc = token("USDC").address;
    const usdt = token("USDT").address;
    const amount = units("USDC", "10");
    const q = await fetchSwapQuote(config, {
      chainId: CHAIN_ID,
      router: d.contracts.router,
      factory: d.contracts.factory,
      tokenIn: usdc,
      tokenOut: usdt,
      mode: "exactIn",
      amount,
      intermediates: [],
    });
    if (q.status !== "ok") throw new Error(q.status);
    await approve(config, USER, usdc, d.contracts.router, amount);
    await mined(
      config,
      await sendSwap(config, {
        chainId: CHAIN_ID,
        router: d.contracts.router,
        account: USER,
        call: buildSwapCall({
          mode: "exactIn",
          path: q.path,
          nativeIn: false,
          nativeOut: false,
          amountIn: q.amountIn,
          amountOut: q.amountOut,
          slippageBps: 50,
          recipient: USER,
          deadline: deadlineFromNow(20),
        }),
      }),
    );

    const snap = await fetchPoolsSnapshot(config, { chainId: CHAIN_ID, deployment: d });
    expect(snap.rows).toHaveLength(d.pairs.length);
    const direct = await readContracts(config, {
      allowFailure: false,
      contracts: d.pairs.map((p) => ({
        chainId: CHAIN_ID,
        address: p.address,
        abi: aetherPairAbi,
        functionName: "getReserves" as const,
      })),
    });
    snap.rows.forEach((row, i) => {
      expect([row.reserve0, row.reserve1]).toEqual([direct[i]?.[0], direct[i]?.[1]]);
    });
    expect(snap.totalAllocPoint).toBe(
      d.pairs.reduce((s, _p, i) => s + (snap.rows[i]?.allocPoint ?? 0n), 0n),
    );
    expect(snap.farmBalance).toBeGreaterThan(0n);

    const progress: number[] = [];
    const scan = await scanPoolLogs(config, {
      chainId: CHAIN_ID,
      factory: d.contracts.factory,
      pairs: d.pairs.map((p) => p.address),
      fromBlock: d.logScanFromBlock,
      onProgress: (p) => progress.push(p.scannedTo),
      useCache: false,
    });
    expect(progress.length).toBeGreaterThan(1);
    const usdcUsdt = d.pairs.find((p) => p.label === "USDC/USDT");
    if (!usdcUsdt) throw new Error("pair");
    expect(scan.swaps.some((s) => s.pair === usdcUsdt.address.toLowerCase())).toBe(true);
    expect(scan.syncs.length).toBeGreaterThanOrEqual(d.pairs.length); // ≥ one Sync per seeded pool

    const dec = new Map(d.tokens.map((t) => [t.address.toLowerCase(), t.decimals]));
    const activity = aggregateActivity(
      scan.swaps,
      [
        {
          address: usdcUsdt.address,
          token0: usdcUsdt.token0,
          token1: usdcUsdt.token1,
          decimals0: dec.get(usdcUsdt.token0.toLowerCase()) ?? 18,
          decimals1: dec.get(usdcUsdt.token1.toLowerCase()) ?? 18,
        },
      ],
      new Map([
        [usdc.toLowerCase(), 1],
        [usdt.toLowerCase(), 1],
      ]),
      Math.floor(Date.now() / 1000) + 5,
      scan.historyStart,
    ).get(usdcUsdt.address.toLowerCase());
    expect(activity?.volume24hUsd).toBeGreaterThanOrEqual(10);
    // A freshly deployed chain has minutes of history, and says so.
    expect(coverageLabel(activity?.coverageSec ?? 0).full).toBe(false);
  });
});

describe("wrap / unwrap", () => {
  it("wraps ETH into WETH and back through WETH9 itself", async () => {
    const amount = parseEther("0.01");
    const wethBal = () =>
      readContract(config, {
        chainId: CHAIN_ID,
        address: d.contracts.weth,
        abi: weth9Abi,
        functionName: "balanceOf",
        args: [USER],
      });
    const before = await wethBal();
    await mined(
      config,
      await sendWrap(config, {
        chainId: CHAIN_ID,
        weth: d.contracts.weth,
        account: USER,
        call: buildWrapCall("wrap", amount),
      }),
    );
    expect((await wethBal()) - before).toBe(amount);
    await mined(
      config,
      await sendWrap(config, {
        chainId: CHAIN_ID,
        weth: d.contracts.weth,
        account: USER,
        call: buildWrapCall("unwrap", amount),
      }),
    );
    expect(await wethBal()).toBe(before);
  });
});

describe("factory", () => {
  it("now also holds the pair created above (other test files may add more)", async () => {
    const n = await readContract(config, {
      chainId: CHAIN_ID,
      address: d.contracts.factory,
      abi: aetherFactoryAbi,
      functionName: "allPairsLength",
    });
    expect(n).toBeGreaterThanOrEqual(BigInt(d.pairs.length + 1));
  });
});
