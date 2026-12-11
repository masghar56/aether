import { formatUnits } from "viem";
import type { SwapToken } from "./tokens";

function tokenValue(
  t: SwapToken,
  balance: bigint | undefined,
  prices: ReadonlyMap<string, number>,
) {
  if (!balance) return 0;
  const price = prices.get(t.id);
  return price === undefined ? 0 : Number(formatUnits(balance, t.decimals)) * price;
}

/** Sort: by USD value (pool-implied), then holdings without a price, then zero balances. */
export function sortTokens(
  tokens: readonly SwapToken[],
  balances: ReadonlyMap<string, bigint>,
  prices: ReadonlyMap<string, number>,
): SwapToken[] {
  const rank = (t: SwapToken) => {
    const b = balances.get(t.id) ?? 0n;
    if (b === 0n) return 2;
    return prices.has(t.id) ? 0 : 1;
  };
  return tokens
    .map((t, index) => ({ t, index }))
    .sort((a, b) => {
      const ra = rank(a.t);
      const rb = rank(b.t);
      if (ra !== rb) return ra - rb;
      if (ra === 0) {
        const diff =
          tokenValue(b.t, balances.get(b.t.id), prices) -
          tokenValue(a.t, balances.get(a.t.id), prices);
        if (diff !== 0) return diff;
      }
      return a.index - b.index;
    })
    .map((x) => x.t);
}

export function matchesQuery(t: SwapToken, q: string): boolean {
  const query = q.trim().toLowerCase();
  if (!query) return true;
  return (
    t.symbol.toLowerCase().includes(query) ||
    t.name.toLowerCase().includes(query) ||
    (t.kind === "erc20" && t.address.toLowerCase().includes(query))
  );
}
