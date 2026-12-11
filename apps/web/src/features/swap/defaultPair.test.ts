import { describe, expect, it } from "vitest";
import type { Address } from "viem";
import { erc20, nativeToken } from "@/lib/swap/tokens";
import { defaultPair } from "./defaultPair";

const tok = (n: number, symbol: string, verified = true) =>
  erc20(
    `0x${n.toString(16).padStart(40, "0")}` as Address,
    { symbol, name: symbol, decimals: 18 },
    verified,
  );

describe("defaultPair", () => {
  it("opens on USDC → USDT, never a wrapped-native pair", () => {
    const list = [
      nativeToken({ symbol: "ETH", name: "Ether", decimals: 18 }),
      tok(1, "WETH"),
      tok(2, "USDC"),
      tok(3, "USDT"),
    ];
    expect(defaultPair(list).map((t) => t?.symbol)).toEqual(["USDC", "USDT"]);
  });
  it("falls back to WBTC/USDC, and ignores unverified look-alikes", () => {
    expect(
      defaultPair([tok(1, "USDT", false), tok(2, "USDC"), tok(3, "WBTC")]).map((t) => t?.symbol),
    ).toEqual(["WBTC", "USDC"]);
    expect(defaultPair([tok(1, "WETH")])).toEqual([undefined, undefined]);
  });
});
