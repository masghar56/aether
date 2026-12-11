/**
 * Pool-implied USD prices: USDC is taken as $1 and every other token is priced by walking the
 * pools outward from it (breadth-first, so the most direct route wins). A testnet has no
 * oracle; these are only used to order the token list by balance value.
 */
export interface PoolSnapshot {
  readonly token0: string;
  readonly token1: string;
  readonly reserve0: bigint;
  readonly reserve1: bigint;
}

export function poolImpliedUsdPrices(
  pools: readonly PoolSnapshot[],
  decimals: ReadonlyMap<string, number>,
  anchor: string,
): Map<string, number> {
  const key = (a: string) => a.toLowerCase();
  const prices = new Map<string, number>([[key(anchor), 1]]);
  const queue = [key(anchor)];
  while (queue.length > 0) {
    const known = queue.shift() as string;
    const knownPrice = prices.get(known) ?? 0;
    for (const p of pools) {
      const t0 = key(p.token0);
      const t1 = key(p.token1);
      if (p.reserve0 === 0n || p.reserve1 === 0n) continue;
      const [other, rKnown, rOther] =
        t0 === known
          ? [t1, p.reserve0, p.reserve1]
          : t1 === known
            ? [t0, p.reserve1, p.reserve0]
            : [null, 0n, 0n];
      if (!other || prices.has(other)) continue;
      const dKnown = decimals.get(known);
      const dOther = decimals.get(other);
      if (dKnown === undefined || dOther === undefined) continue;
      // price(other) = price(known) × (reserveKnown / 10^dKnown) / (reserveOther / 10^dOther)
      const ratio = Number(rKnown) / 10 ** dKnown / (Number(rOther) / 10 ** dOther);
      prices.set(other, knownPrice * ratio);
      queue.push(other);
    }
  }
  return prices;
}
