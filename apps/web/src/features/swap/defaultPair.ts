import type { SwapToken } from "@/lib/swap/tokens";

/**
 * The pair the swap opens with: always token/token and deep (CLAUDE.md, phase 7). Never a
 * wrapped-native pair: those pools hold ~$60/side, where a $100 trade moves the price ~86%.
 */
export const DEFAULT_PAIR_SYMBOLS = [
  ["USDC", "USDT"],
  ["WBTC", "USDC"],
] as const;

export function defaultPair(
  tokens: readonly SwapToken[],
): [SwapToken | undefined, SwapToken | undefined] {
  const bySymbol = (sym: string) =>
    tokens.find((t) => t.kind === "erc20" && t.verified && t.symbol === sym);
  for (const [a, b] of DEFAULT_PAIR_SYMBOLS) {
    const x = bySymbol(a);
    const y = bySymbol(b);
    if (x && y) return [x, y];
  }
  return [undefined, undefined];
}
