import { describe, expect, it } from "vitest";
import type { Address } from "viem";
import { matchesQuery, sortTokens } from "./tokenSearch";
import { erc20, nativeToken } from "./tokens";

const tok = (n: number, symbol: string) =>
  erc20(
    `0x${n.toString(16).padStart(40, "0")}` as Address,
    { symbol, name: `${symbol} Token`, decimals: 18 },
    true,
  );
const ETH = nativeToken({ symbol: "ETH", name: "Ether", decimals: 18 });
const USDC = tok(1, "USDC");
const DAI = tok(2, "DAI");
const LINK = tok(3, "LINK");
const ODD = tok(4, "ODD");

describe("token list sorting", () => {
  it("orders by balance value, then unpriced holdings, then zero balances", () => {
    const E18 = 10n ** 18n;
    const balances = new Map([
      [USDC.id, 50n * E18], // $50
      [LINK.id, 10n * E18], // $180
      [ODD.id, 5n * E18], // no price
      [ETH.id, 0n],
    ]);
    const prices = new Map([
      [USDC.id, 1],
      [LINK.id, 18],
      [ETH.id, 3000],
      [DAI.id, 1],
    ]);
    expect(sortTokens([ETH, USDC, DAI, LINK, ODD], balances, prices).map((t) => t.symbol)).toEqual([
      "LINK",
      "USDC",
      "ODD",
      "ETH",
      "DAI",
    ]);
  });

  it("searches symbol, name and address", () => {
    expect(matchesQuery(LINK, "lin")).toBe(true);
    expect(matchesQuery(LINK, "link token")).toBe(true);
    expect(matchesQuery(LINK, LINK.kind === "erc20" ? LINK.address.slice(0, 12) : "")).toBe(true);
    expect(matchesQuery(ETH, "0x")).toBe(false);
  });
});
