import { describe, expect, it } from "vitest";
import { classifyQuoteFailures, describeSwapError, revertErrorName } from "./errors";

/** Shape of viem's ContractFunctionExecutionError → ContractFunctionRevertedError chain. */
const revert = (errorName: string) => ({
  shortMessage: "The contract function reverted.",
  cause: { name: "ContractFunctionRevertedError", data: { errorName, args: [] } },
});

describe("swap error decoding", () => {
  it("finds the custom error deep in the cause chain", () => {
    expect(revertErrorName({ cause: revert("AetherRouter__Expired") })).toBe(
      "AetherRouter__Expired",
    );
  });
  it("turns our errors into plain sentences", () => {
    expect(describeSwapError(revert("AetherRouter__InsufficientOutputAmount"))).toMatch(
      /price moved beyond your slippage tolerance/,
    );
    expect(describeSwapError(revert("AetherRouter__Expired"))).toMatch(/deadline passed/);
    expect(describeSwapError(revert("TransferHelper__TransferFromFailed"))).toMatch(/approval/);
  });
  it("names unknown custom errors instead of hiding them", () => {
    expect(describeSwapError(revert("Weird__Thing"))).toBe(
      "The transaction would revert (Weird__Thing).",
    );
  });
  it("treats wallet rejections as such", () => {
    expect(describeSwapError({ code: 4001, message: "User denied" })).toBe(
      "You rejected the request in your wallet.",
    );
  });
  it("falls back to viem's shortMessage", () => {
    expect(describeSwapError({ shortMessage: "HTTP request failed." })).toBe(
      "HTTP request failed.",
    );
  });
});

describe("classifyQuoteFailures", () => {
  it("no pools anywhere → noRoute", () => {
    expect(
      classifyQuoteFailures([
        revert("AetherLibrary__PairNotFound"),
        revert("AetherLibrary__PairNotFound"),
      ]),
    ).toBe("noRoute");
  });
  it("a pool exists but is too small → insufficientLiquidity", () => {
    expect(
      classifyQuoteFailures([
        revert("AetherLibrary__PairNotFound"),
        revert("AetherLibrary__InsufficientLiquidity"),
      ]),
    ).toBe("insufficientLiquidity");
  });
  it("undecodable failures (RPC down) → error, so the user gets a retry", () => {
    expect(classifyQuoteFailures([{ shortMessage: "HTTP request failed." }])).toBe("error");
  });
});
