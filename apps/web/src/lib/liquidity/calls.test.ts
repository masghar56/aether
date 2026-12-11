import { describe, expect, it } from "vitest";
import type { Address } from "viem";
import { buildAddLiquidityCall, buildRemoveLiquidityCall } from "./calls";

const A = "0x00000000000000000000000000000000000000aa" as Address;
const WETH = "0x00000000000000000000000000000000000000e7" as Address;
const ME = "0x0000000000000000000000000000000000000001" as Address;

describe("add liquidity call", () => {
  it("token/token → addLiquidity with slippage on both minimums", () => {
    const c = buildAddLiquidityCall({
      a: { address: A, amount: 1000n },
      b: { address: WETH, amount: 2000n },
      slippageBps: 50,
      recipient: ME,
      deadline: 9n,
    });
    expect(c).toEqual({
      functionName: "addLiquidity",
      args: [A, WETH, 1000n, 2000n, 995n, 1990n, ME, 9n],
    });
  });
  it("one native side → addLiquidityETH with the ETH as value, whichever side it's on", () => {
    const c = buildAddLiquidityCall({
      a: { address: undefined, amount: 2000n },
      b: { address: A, amount: 1000n },
      slippageBps: 100,
      recipient: ME,
      deadline: 9n,
    });
    expect(c).toEqual({
      functionName: "addLiquidityETH",
      args: [A, 1000n, 990n, 1980n, ME, 9n],
      value: 2000n,
    });
  });
});

describe("remove liquidity call", () => {
  const base = {
    tokenA: WETH,
    tokenB: A,
    weth: WETH,
    liquidity: 7n,
    minA: 1n,
    minB: 2n,
    recipient: ME,
    deadline: 9n,
  };
  const permit = { v: 27, r: "0x01" as const, s: "0x02" as const };
  it.each([
    [false, undefined, "removeLiquidity", [WETH, A, 7n, 1n, 2n, ME, 9n]],
    [true, undefined, "removeLiquidityETH", [A, 7n, 2n, 1n, ME, 9n]],
    [
      false,
      permit,
      "removeLiquidityWithPermit",
      [WETH, A, 7n, 1n, 2n, ME, 9n, false, 27, "0x01", "0x02"],
    ],
    [
      true,
      permit,
      "removeLiquidityETHWithPermit",
      [A, 7n, 2n, 1n, ME, 9n, false, 27, "0x01", "0x02"],
    ],
  ] as const)("receiveNative=%s permit=%s → %s", (receiveNative, p, fn, args) => {
    const c = buildRemoveLiquidityCall({ ...base, receiveNative, permit: p });
    expect(c.functionName).toBe(fn);
    expect(c.args).toEqual(args);
  });
  it("refuses 'receive as ETH' on a pair without WETH", () => {
    expect(() =>
      buildRemoveLiquidityCall({ ...base, tokenA: A, tokenB: A, receiveNative: true }),
    ).toThrow();
  });
});
