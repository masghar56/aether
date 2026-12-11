/**
 * Liquidity math mirroring AetherPair.mint/burn and AetherRouter02._addLiquidity. The pair is
 * the authority; these mirror it for previews (and are checked against it in tests).
 */

/** LP burned to address(0) by the first deposit, forever: a pool can never be fully drained. */
export const MINIMUM_LIQUIDITY = 1000n;

export function sqrt(n: bigint): bigint {
  if (n < 0n) throw new Error("sqrt of negative");
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

/** AetherLibrary.quote: the amount of B worth `amountA` at the current reserve ratio. */
export function quote(amountA: bigint, reserveA: bigint, reserveB: bigint): bigint {
  if (amountA <= 0n) throw new Error("amount must be > 0");
  if (reserveA <= 0n || reserveB <= 0n) throw new Error("empty pool");
  return (amountA * reserveB) / reserveA;
}

export function isEmptyPool(reserveA: bigint, reserveB: bigint): boolean {
  return reserveA === 0n && reserveB === 0n;
}

/**
 * The follower amount for the side the user didn't type: the matching amount at the current
 * ratio. Undefined for an empty pool (the first LP sets both amounts, and with them the price).
 */
export function deriveOtherAmount(
  amount: bigint,
  reserveOfTyped: bigint,
  reserveOfOther: bigint,
): bigint | undefined {
  if (isEmptyPool(reserveOfTyped, reserveOfOther) || amount <= 0n) return undefined;
  return quote(amount, reserveOfTyped, reserveOfOther);
}

/**
 * What the router actually takes from desired amounts (AetherRouter02._addLiquidity, before the
 * min checks): all of one side and the matching amount of the other. The rest is never pulled
 * (ERC20) or is refunded (native).
 */
export function routerUsedAmounts(
  desiredA: bigint,
  desiredB: bigint,
  reserveA: bigint,
  reserveB: bigint,
): { usedA: bigint; usedB: bigint; unusedA: bigint; unusedB: bigint } {
  if (isEmptyPool(reserveA, reserveB)) {
    return { usedA: desiredA, usedB: desiredB, unusedA: 0n, unusedB: 0n };
  }
  const bOptimal = quote(desiredA, reserveA, reserveB);
  if (bOptimal <= desiredB) {
    return { usedA: desiredA, usedB: bOptimal, unusedA: 0n, unusedB: desiredB - bOptimal };
  }
  const aOptimal = quote(desiredB, reserveB, reserveA);
  return { usedA: aOptimal, usedB: desiredB, unusedA: desiredA - aOptimal, unusedB: 0n };
}

/**
 * LP minted by AetherPair.mint (protocol fee off, as deployed): the first deposit gets
 * sqrt(a·b) − MINIMUM_LIQUIDITY; later ones min(a·supply/rA, b·supply/rB). 0 = the pair would
 * revert with InsufficientLiquidityMinted.
 */
export function lpMinted(p: {
  amountA: bigint;
  amountB: bigint;
  reserveA: bigint;
  reserveB: bigint;
  totalSupply: bigint;
}): bigint {
  if (p.totalSupply === 0n) {
    const root = sqrt(p.amountA * p.amountB);
    return root > MINIMUM_LIQUIDITY ? root - MINIMUM_LIQUIDITY : 0n;
  }
  if (p.reserveA === 0n || p.reserveB === 0n) return 0n;
  const a = (p.amountA * p.totalSupply) / p.reserveA;
  const b = (p.amountB * p.totalSupply) / p.reserveB;
  return a < b ? a : b;
}

/** Your share of the pool (percent) after depositing, counting LP you already hold. */
export function shareAfterDeposit(p: {
  minted: bigint;
  userLp: bigint;
  totalSupply: bigint;
}): number {
  const newSupply = p.totalSupply === 0n ? p.minted + MINIMUM_LIQUIDITY : p.totalSupply + p.minted;
  if (newSupply === 0n) return 0;
  return Number(((p.userLp + p.minted) * 1_000_000n) / newSupply) / 10_000;
}

/** Price one side implies for the other, in display units (for the first-LP warning). */
export function impliedPrice(
  amountA: bigint,
  decimalsA: number,
  amountB: bigint,
  decimalsB: number,
): { bPerA: number; aPerB: number } | undefined {
  if (amountA <= 0n || amountB <= 0n) return undefined;
  const a = Number(amountA) / 10 ** decimalsA;
  const b = Number(amountB) / 10 ** decimalsB;
  return { bPerA: b / a, aPerB: a / b };
}

/** AetherPair.burn: each side's pro-rata share of the reserves. */
export function removalAmounts(
  liquidity: bigint,
  reserveA: bigint,
  reserveB: bigint,
  totalSupply: bigint,
): { amountA: bigint; amountB: bigint } {
  if (totalSupply === 0n) return { amountA: 0n, amountB: 0n };
  return {
    amountA: (liquidity * reserveA) / totalSupply,
    amountB: (liquidity * reserveB) / totalSupply,
  };
}

/**
 * LP to remove for a slider position. MAX (or 100%) is the exact balance, never a computed
 * percentage of it, so no dust is left behind.
 */
export function liquidityForPercent(balance: bigint, percent: number, isMax: boolean): bigint {
  if (isMax || percent >= 100) return balance;
  if (percent <= 0) return 0n;
  return (balance * BigInt(Math.floor(percent * 100))) / 10_000n;
}

/** A position = LP in the wallet + LP staked in the farm, both counted. */
export function positionBreakdown(p: {
  walletLp: bigint;
  stakedLp: bigint;
  totalSupply: bigint;
  reserveA: bigint;
  reserveB: bigint;
}) {
  const totalLp = p.walletLp + p.stakedLp;
  const { amountA, amountB } = removalAmounts(totalLp, p.reserveA, p.reserveB, p.totalSupply);
  const sharePct =
    p.totalSupply === 0n ? 0 : Number((totalLp * 1_000_000n) / p.totalSupply) / 10_000;
  return { totalLp, amountA, amountB, sharePct };
}
