import { describe, expect, it } from "vitest";
import type { Address } from "viem";
import { candidatePaths, pickBestQuote, type PathQuote } from "./routing";

const A = "0x000000000000000000000000000000000000000a" as Address;
const B = "0x000000000000000000000000000000000000000b" as Address;
const WETH = "0x00000000000000000000000000000000000000e7" as Address;
const USDC = "0x00000000000000000000000000000000000000c1" as Address;
const AETH = "0x00000000000000000000000000000000000000ae" as Address;

describe("candidatePaths", () => {
  it("returns direct first, then one hop via each intermediate", () => {
    expect(candidatePaths(A, B, [WETH, USDC, AETH])).toEqual([
      [A, B],
      [A, WETH, B],
      [A, USDC, B],
      [A, AETH, B],
    ]);
  });
  it("skips intermediates equal to either end (case-insensitively) and duplicates", () => {
    expect(
      candidatePaths(USDC, B, [WETH, USDC.toUpperCase().replace("0X", "0x") as Address, WETH]),
    ).toEqual([
      [USDC, B],
      [USDC, WETH, B],
    ]);
  });
  it("has no path from a token to itself", () => {
    expect(candidatePaths(A, A, [WETH])).toEqual([]);
  });
});

const q = (path: Address[], amounts: bigint[]): PathQuote => ({ path, amounts });

describe("pickBestQuote", () => {
  const direct = q([A, B], [1000n, 900n]);
  const viaWeth = q([A, WETH, B], [1000n, 5n, 950n]);
  const viaUsdc = q([A, USDC, B], [1000n, 7n, 940n]);

  it("exact-in: picks the largest output among several quotes", () => {
    expect(pickBestQuote([direct, viaWeth, viaUsdc], "exactIn")).toBe(viaWeth);
  });

  it("exact-out: picks the smallest input", () => {
    const a = q([A, B], [1200n, 1000n]);
    const b = q([A, WETH, B], [1100n, 3n, 1000n]);
    const c = q([A, USDC, B], [1150n, 3n, 1000n]);
    expect(pickBestQuote([a, b, c], "exactOut")).toBe(b);
  });

  it("ignores failed paths (undefined) and zero amounts", () => {
    const zero = q([A, USDC, B], [1000n, 0n, 0n]);
    expect(pickBestQuote([undefined, zero, direct, undefined], "exactIn")).toBe(direct);
    expect(pickBestQuote([undefined, zero], "exactIn")).toBeUndefined();
  });

  it("breaks ties toward the earlier (shorter) candidate", () => {
    const tie = q([A, WETH, B], [1000n, 5n, 900n]);
    expect(pickBestQuote([direct, tie], "exactIn")).toBe(direct);
  });
});
