import { describe, expect, it } from "vitest";
import type { Address } from "viem";
import { erc20, nativeToken } from "@/lib/swap/tokens";
import { parseTokenParam, tokenParam } from "./urlTokens";

const ETH = nativeToken({ symbol: "ETH", name: "Ether", decimals: 18 });
const USDC = erc20(
  "0x00000000000000000000000000000000000000c1" as Address,
  { symbol: "USDC", name: "USDC", decimals: 6 },
  true,
);
const list = [ETH, USDC];

describe("pair in the URL", () => {
  it("round-trips by symbol", () => {
    expect(tokenParam(USDC, list)).toBe("USDC");
    expect(parseTokenParam("usdc", list)).toBe(USDC);
    expect(parseTokenParam("ETH", list)).toBe(ETH);
    expect(parseTokenParam("native", list)).toBe(ETH);
  });
  it("accepts addresses and ignores unknowns", () => {
    expect(
      parseTokenParam(
        USDC.kind === "erc20" ? USDC.address.toUpperCase().replace("0X", "0x") : "",
        list,
      ),
    ).toBe(USDC);
    expect(parseTokenParam("DOGE", list)).toBeUndefined();
    expect(parseTokenParam(null, list)).toBeUndefined();
  });
});
