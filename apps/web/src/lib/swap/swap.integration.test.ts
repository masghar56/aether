/**
 * Swap layer against the REAL deployed contracts on a local hardhat node (see
 * test-integration/globalSetup.ts). These are the same functions the swap hooks call:
 * fetchSwapQuote, readAllowance, sendApprove, simulateSwap/sendSwap, describeSwapError.
 *
 * What's real: contracts, router calls, multicall-less batched reads, simulation, revert
 * decoding, receipts, balances. What isn't: the wallet UI. wagmi's `mock` connector forwards
 * eth_sendTransaction to the node, which signs with its unlocked dev account, so there's no
 * signing popup to click through. The React hooks/components are covered by unit tests, not here.
 */
import { beforeAll, describe, expect, inject, it, vi } from "vitest";
import { defineChain, parseEther, parseUnits, type Address } from "viem";
import { createConfig, http, type Config } from "wagmi";
import {
  connect,
  getBalance,
  readContract,
  waitForTransactionReceipt,
  writeContract,
} from "wagmi/actions";
import { mock } from "wagmi/connectors";
import { deploymentSchema, type Deployment } from "@aether/contracts/config/deployment";
import { testTokenAbi } from "@/generated/abis";
import { MULTICALL3_ADDRESS } from "@aether/contracts/config/chains";
import "@/test/integration/providedContext";
import { describeSwapError } from "./errors";
import { readAllowance, sendApprove, sendSwap, simulateSwap, waitForTx } from "./execute";
import { fetchSwapQuote, pairAddressFor, type QuoteRequest } from "./quote";
import { buildSwapCall, deadlineFromNow } from "./swapCall";
import type { TradeMode } from "./routing";

// Hardhat dev account #1 (not the deployer): starts with 10 000 ETH and no tokens.
const USER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as Address;
const CHAIN_ID = 31337;

let config: Config;
let d: Deployment;
const addr = (sym: string): Address => {
  const t = d.tokens.find((x) => x.symbol === sym);
  if (!t) throw new Error(`no ${sym}`);
  return t.address;
};
const units = (sym: string, v: string) =>
  parseUnits(v, d.tokens.find((x) => x.symbol === sym)?.decimals ?? 18);

const balanceOf = (token: Address) =>
  readContract(config, {
    chainId: CHAIN_ID,
    address: token,
    abi: testTokenAbi,
    functionName: "balanceOf",
    args: [USER],
  });

function request(
  tokenIn: Address,
  tokenOut: Address,
  mode: TradeMode,
  amount: bigint,
): QuoteRequest {
  return {
    chainId: CHAIN_ID,
    router: d.contracts.router,
    factory: d.contracts.factory,
    tokenIn,
    tokenOut,
    mode,
    amount,
    intermediates: [d.contracts.weth, addr("USDC"), addr("AETH")],
    initCodeHash: d.initCodeHash,
  };
}

async function quoteOk(req: QuoteRequest) {
  const q = await fetchSwapQuote(config, req);
  if (q.status !== "ok") throw new Error(`quote failed: ${q.status}`);
  return q;
}

async function mined(hash: `0x${string}`) {
  const r = await waitForTx(config, { chainId: CHAIN_ID, hash });
  expect(r.status).toBe("success");
  return r;
}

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
  const connector = config.connectors[0];
  if (!connector) throw new Error("no connector");
  await connect(config, { connector });
  // Fund the user through the real TestToken faucet (1000 per token).
  for (const sym of ["USDC", "USDT"]) {
    const hash = await writeContract(config, {
      chainId: CHAIN_ID,
      address: addr(sym),
      abi: testTokenAbi,
      functionName: "faucet",
      account: USER,
    });
    await waitForTransactionReceipt(config, { hash });
  }
});

describe("quoting on-chain", () => {
  it("token/token: picks the direct deep pool with negligible impact", async () => {
    const q = await quoteOk(request(addr("USDC"), addr("USDT"), "exactIn", units("USDC", "100")));
    expect(q.path).toEqual([addr("USDC"), addr("USDT")]);
    expect(q.amountOut).toBeGreaterThan(units("USDT", "99.5"));
    expect(q.priceImpactPct).toBeLessThan(0.1);
    // direct, via WETH, via AETH (USDC is an endpoint, so not an intermediate)
    expect(q.candidates).toBe(3);
  });

  it("routes LINK → USDC through WETH (LINK has no USDC pool) and reports real impact", async () => {
    const q = await quoteOk(request(addr("LINK"), addr("USDC"), "exactIn", units("LINK", "1")));
    expect(q.path).toEqual([addr("LINK"), d.contracts.weth, addr("USDC")]);
    expect(q.hops).toHaveLength(2);
    // 1 LINK ($18) through two ~$60/side pools: a large but finite impact.
    expect(q.priceImpactPct).toBeGreaterThan(5);
    expect(q.priceImpactPct).toBeLessThan(60);
  });

  it("CREATE2 pool addresses match the factory's, and the batched reserves equal the fallback's", async () => {
    for (const p of d.pairs) {
      const { pair } = pairAddressFor(d.contracts.factory, p.token0, p.token1, d.initCodeHash);
      expect(pair.toLowerCase()).toBe(p.address.toLowerCase());
    }
    // Two hops (LINK → WETH → USDC), so both pools come from the batch. The same quote without
    // the hash takes the factory path, and with a wrong hash every computed pool fails its check
    // and falls back: all three must agree exactly.
    const req = request(addr("LINK"), addr("USDC"), "exactIn", units("LINK", "1"));
    const batched = await quoteOk(req);
    const viaFactory = await quoteOk({ ...req, initCodeHash: undefined });
    const wrongHash = await quoteOk({ ...req, initCodeHash: `0x${"11".repeat(32)}` });
    expect(batched.hops).toHaveLength(2);
    expect(batched).toEqual(viaFactory);
    expect(wrongHash).toEqual(viaFactory);
  });

  it("a quote is one HTTP round trip with the hash, three without (app-like transport)", async () => {
    // Like lib/wagmi.ts on this chain: Multicall3 (the local deploy places it, as on public
    // chains) and no retries. The file's own config has neither, so viem would send every pool
    // read separately and retry hardhat's revert code for pools that don't exist.
    const chain = defineChain({
      id: CHAIN_ID,
      name: "Hardhat",
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: { default: { http: [inject("rpcUrl")] } },
      contracts: { multicall3: { address: MULTICALL3_ADDRESS } },
    });
    const appLike = createConfig({
      chains: [chain],
      transports: { [CHAIN_ID]: http(inject("rpcUrl"), { batch: { wait: 16 }, retryCount: 0 }) },
      storage: null,
    });
    const req = request(addr("LINK"), addr("USDC"), "exactIn", units("LINK", "2"));
    const spy = vi.spyOn(globalThis, "fetch");
    try {
      const fast = await fetchSwapQuote(appLike, req);
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockClear();
      const slow = await fetchSwapQuote(appLike, { ...req, initCodeHash: undefined });
      expect(spy).toHaveBeenCalledTimes(3);
      expect(fast.status).toBe("ok");
      expect(fast).toEqual(slow);
    } finally {
      spy.mockRestore();
    }
  });

  it("exact-out returns the input needed for an exact output", async () => {
    const q = await quoteOk(request(addr("USDC"), addr("USDT"), "exactOut", units("USDT", "50")));
    expect(q.amountOut).toBe(units("USDT", "50"));
    expect(q.amountIn).toBeGreaterThan(units("USDC", "50"));
    expect(q.amountIn).toBeLessThan(units("USDC", "50.2"));
  });

  it("asking a shallow pool for more than it holds → insufficientLiquidity", async () => {
    const q = await fetchSwapQuote(
      config,
      request(addr("USDC"), d.contracts.weth, "exactOut", parseEther("1")),
    );
    expect(q.status).toBe("insufficientLiquidity");
  });
});

describe("approve + swap through the real router", () => {
  it("approves the exact amount, then swaps token → token", async () => {
    const amount = units("USDC", "100");
    expect(
      await readAllowance(config, {
        chainId: CHAIN_ID,
        token: addr("USDC"),
        owner: USER,
        spender: d.contracts.router,
      }),
    ).toBe(0n);
    await mined(
      await sendApprove(config, {
        chainId: CHAIN_ID,
        token: addr("USDC"),
        spender: d.contracts.router,
        amount,
        kind: "exact",
        account: USER,
      }),
    );
    expect(
      await readAllowance(config, {
        chainId: CHAIN_ID,
        token: addr("USDC"),
        owner: USER,
        spender: d.contracts.router,
      }),
    ).toBe(amount);

    const q = await quoteOk(request(addr("USDC"), addr("USDT"), "exactIn", amount));
    const call = buildSwapCall({
      mode: "exactIn",
      path: q.path,
      nativeIn: false,
      nativeOut: false,
      amountIn: q.amountIn,
      amountOut: q.amountOut,
      slippageBps: 50,
      recipient: USER,
      deadline: deadlineFromNow(20),
    });
    expect(call.functionName).toBe("swapExactTokensForTokens");
    const [usdcBefore, usdtBefore] = [await balanceOf(addr("USDC")), await balanceOf(addr("USDT"))];
    await mined(
      await sendSwap(config, {
        chainId: CHAIN_ID,
        router: d.contracts.router,
        call,
        account: USER,
      }),
    );
    expect(await balanceOf(addr("USDC"))).toBe(usdcBefore - amount);
    // Nobody traded in between, so exactly the quoted amount arrives.
    expect((await balanceOf(addr("USDT"))) - usdtBefore).toBe(q.amountOut);
    // Exact approval is used up.
    expect(
      await readAllowance(config, {
        chainId: CHAIN_ID,
        token: addr("USDC"),
        owner: USER,
        spender: d.contracts.router,
      }),
    ).toBe(0n);
  });

  it("swaps native in (ETH → USDC) with swapExactETHForTokens", async () => {
    const amount = parseEther("0.001");
    const q = await quoteOk(request(d.contracts.weth, addr("USDC"), "exactIn", amount));
    const call = buildSwapCall({
      mode: "exactIn",
      path: q.path,
      nativeIn: true,
      nativeOut: false,
      amountIn: q.amountIn,
      amountOut: q.amountOut,
      slippageBps: 50,
      recipient: USER,
      deadline: deadlineFromNow(20),
    });
    expect(call.functionName).toBe("swapExactETHForTokens");
    expect(call.value).toBe(amount);
    const before = await balanceOf(addr("USDC"));
    await mined(
      await sendSwap(config, {
        chainId: CHAIN_ID,
        router: d.contracts.router,
        call,
        account: USER,
      }),
    );
    expect((await balanceOf(addr("USDC"))) - before).toBe(q.amountOut);
  });

  it("swaps to an exact amount of native out (USDC → ETH) with swapTokensForExactETH, unlimited approval", async () => {
    await mined(
      await sendApprove(config, {
        chainId: CHAIN_ID,
        token: addr("USDC"),
        spender: d.contracts.router,
        amount: 0n,
        kind: "unlimited",
        account: USER,
      }),
    );
    const want = parseEther("0.0005");
    const q = await quoteOk(request(addr("USDC"), d.contracts.weth, "exactOut", want));
    const call = buildSwapCall({
      mode: "exactOut",
      path: q.path,
      nativeIn: false,
      nativeOut: true,
      amountIn: q.amountIn,
      amountOut: q.amountOut,
      slippageBps: 50,
      recipient: USER,
      deadline: deadlineFromNow(20),
    });
    expect(call.functionName).toBe("swapTokensForExactETH");
    const ethBefore = (await getBalance(config, { address: USER, chainId: CHAIN_ID })).value;
    const usdcBefore = await balanceOf(addr("USDC"));
    const r = await mined(
      await sendSwap(config, {
        chainId: CHAIN_ID,
        router: d.contracts.router,
        call,
        account: USER,
      }),
    );
    const ethAfter = (await getBalance(config, { address: USER, chainId: CHAIN_ID })).value;
    expect(ethAfter - ethBefore + r.gasUsed * r.effectiveGasPrice).toBe(want);
    expect(usdcBefore - (await balanceOf(addr("USDC")))).toBe(q.amountIn);
  });

  it("covers the remaining router variants: exact-out token→token, ETH→exact tokens, exact tokens→ETH", async () => {
    const cases = [
      {
        mode: "exactOut",
        inT: addr("USDC"),
        outT: addr("USDT"),
        nativeIn: false,
        nativeOut: false,
        amount: units("USDT", "10"),
        fn: "swapTokensForExactTokens",
      },
      {
        mode: "exactOut",
        inT: d.contracts.weth,
        outT: addr("USDC"),
        nativeIn: true,
        nativeOut: false,
        amount: units("USDC", "1"),
        fn: "swapETHForExactTokens",
      },
      {
        mode: "exactIn",
        inT: addr("USDC"),
        outT: d.contracts.weth,
        nativeIn: false,
        nativeOut: true,
        amount: units("USDC", "1"),
        fn: "swapExactTokensForETH",
      },
    ] as const;
    for (const c of cases) {
      const q = await quoteOk(request(c.inT, c.outT, c.mode, c.amount));
      const call = buildSwapCall({
        mode: c.mode,
        path: q.path,
        nativeIn: c.nativeIn,
        nativeOut: c.nativeOut,
        amountIn: q.amountIn,
        amountOut: q.amountOut,
        slippageBps: 50,
        recipient: USER,
        deadline: deadlineFromNow(20),
      });
      expect(call.functionName).toBe(c.fn);
      await mined(
        await sendSwap(config, {
          chainId: CHAIN_ID,
          router: d.contracts.router,
          call,
          account: USER,
        }),
      );
    }
  });
});

describe("reverts surface as readable text before anything is sent", () => {
  it("a swap the price moved past (1 bps slippage) fails simulation with the slippage message", async () => {
    const amount = units("USDC", "20");
    const q = await quoteOk(request(addr("USDC"), addr("USDT"), "exactIn", amount));
    const call = buildSwapCall({
      mode: "exactIn",
      path: q.path,
      nativeIn: false,
      nativeOut: false,
      amountIn: q.amountIn,
      amountOut: q.amountOut,
      slippageBps: 1,
      recipient: USER,
      deadline: deadlineFromNow(20),
    });

    // Someone else's trade lands first, in the same direction, moving the price > 0.01%.
    const frontRun = await quoteOk(
      request(addr("USDC"), addr("USDT"), "exactIn", units("USDC", "400")),
    );
    await mined(
      await sendSwap(config, {
        chainId: CHAIN_ID,
        router: d.contracts.router,
        account: USER,
        call: buildSwapCall({
          mode: "exactIn",
          path: frontRun.path,
          nativeIn: false,
          nativeOut: false,
          amountIn: frontRun.amountIn,
          amountOut: frontRun.amountOut,
          slippageBps: 50,
          recipient: USER,
          deadline: deadlineFromNow(20),
        }),
      }),
    );

    const usdcBefore = await balanceOf(addr("USDC"));
    let error: unknown;
    try {
      await sendSwap(config, {
        chainId: CHAIN_ID,
        router: d.contracts.router,
        call,
        account: USER,
      });
    } catch (e) {
      error = e;
    }
    expect(error).toBeDefined();
    expect(describeSwapError(error)).toBe(
      "The price moved beyond your slippage tolerance, so you'd receive less than your minimum. Nothing was swapped.",
    );
    expect(await balanceOf(addr("USDC"))).toBe(usdcBefore); // nothing was sent
  });

  it("an expired deadline is decoded too", async () => {
    const q = await quoteOk(request(addr("USDC"), addr("USDT"), "exactIn", units("USDC", "1")));
    const call = buildSwapCall({
      mode: "exactIn",
      path: q.path,
      nativeIn: false,
      nativeOut: false,
      amountIn: q.amountIn,
      amountOut: q.amountOut,
      slippageBps: 50,
      recipient: USER,
      deadline: 1n,
    });
    await expect(
      simulateSwap(config, { chainId: CHAIN_ID, router: d.contracts.router, call, account: USER }),
    ).rejects.toSatisfy((e: unknown) => describeSwapError(e).startsWith("The deadline passed"));
  });
});
