import { describe, expect, it } from "vitest";
import type { Address } from "viem";
import { buildSwapCall, deadlineFromNow, spendAmount } from "./swapCall";

const path = [
  "0x0000000000000000000000000000000000000001",
  "0x0000000000000000000000000000000000000002",
] as Address[];
const to = "0x00000000000000000000000000000000000000aa" as Address;
const base = {
  path,
  recipient: to,
  deadline: 99n,
  amountIn: 1000n,
  amountOut: 2000n,
  slippageBps: 100,
};

describe("buildSwapCall: the six router functions", () => {
  it.each([
    ["exactIn", false, false, "swapExactTokensForTokens", [1000n, 1980n, path, to, 99n], undefined],
    ["exactIn", true, false, "swapExactETHForTokens", [1980n, path, to, 99n], 1000n],
    ["exactIn", false, true, "swapExactTokensForETH", [1000n, 1980n, path, to, 99n], undefined],
    [
      "exactOut",
      false,
      false,
      "swapTokensForExactTokens",
      [2000n, 1010n, path, to, 99n],
      undefined,
    ],
    ["exactOut", true, false, "swapETHForExactTokens", [2000n, path, to, 99n], 1010n],
    ["exactOut", false, true, "swapTokensForExactETH", [2000n, 1010n, path, to, 99n], undefined],
  ] as const)("%s nativeIn=%s nativeOut=%s → %s", (mode, nativeIn, nativeOut, fn, args, value) => {
    const call = buildSwapCall({ ...base, mode, nativeIn, nativeOut });
    expect(call.functionName).toBe(fn);
    expect(call.args).toEqual(args);
    expect(call.value).toBe(value);
  });

  it("refuses native → native", () => {
    expect(() =>
      buildSwapCall({ ...base, mode: "exactIn", nativeIn: true, nativeOut: true }),
    ).toThrow();
  });

  it("approves the slippage maximum for exact-out", () => {
    expect(spendAmount({ mode: "exactIn", amountIn: 1000n, slippageBps: 100 })).toBe(1000n);
    expect(spendAmount({ mode: "exactOut", amountIn: 1000n, slippageBps: 100 })).toBe(1010n);
  });

  it("computes the deadline in unix seconds", () => {
    expect(deadlineFromNow(20, 1_700_000_000_000)).toBe(1_700_000_000n + 1200n);
  });
});
