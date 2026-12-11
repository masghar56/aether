import { isAddress } from "viem";
import type { SwapToken } from "@/lib/swap/tokens";

/** Token → URL param: the symbol for listed tokens (readable, shareable), else the address. */
export function tokenParam(t: SwapToken, tokens: readonly SwapToken[]): string {
  const sameSymbol = tokens.filter((x) => x.symbol.toLowerCase() === t.symbol.toLowerCase());
  if (sameSymbol.length === 1) return t.symbol;
  return t.kind === "native" ? "native" : t.address;
}

/** URL param → token: a symbol (case-insensitive), "native", or an address in the list. */
export function parseTokenParam(
  param: string | null,
  tokens: readonly SwapToken[],
): SwapToken | undefined {
  if (!param) return undefined;
  const p = param.trim().toLowerCase();
  if (p === "native") return tokens.find((t) => t.kind === "native");
  if (isAddress(param, { strict: false }))
    return tokens.find((t) => t.kind === "erc20" && t.id === p);
  const matches = tokens.filter((t) => t.symbol.toLowerCase() === p);
  return matches.length === 1 ? matches[0] : undefined;
}
