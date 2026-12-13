/**
 * Constant-product trade sizing, exact and in bigints. No floats in anything that becomes an
 * amount; floats only for display and percentage comparisons.
 *
 * Notation: a pool holds x of token X and y of token Y (raw units). Its price of X in Y is y/x.
 * A target price is a rational pNum/pDen in the same raw units (Y per X).
 */

/** Floor square root of a non-negative bigint (Newton's method). */
export function isqrt(n: bigint): bigint {
  if (n < 0n) throw new Error("isqrt of a negative number");
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

/** AetherPair / Uniswap V2 output for `amountIn` with the 0.30% fee (the router's getAmountOut). */
export function amountOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint): bigint {
  if (amountIn <= 0n || reserveIn <= 0n || reserveOut <= 0n) return 0n;
  const inWithFee = amountIn * 997n;
  return (inWithFee * reserveOut) / (reserveIn * 1000n + inWithFee);
}

/**
 * The exact amount of X to sell into an (x, y) pool so that its price y/x falls to pNum/pDen,
 * with the 0.30% fee. 0 if the price is already at or below the target.
 *
 * Selling `a` of X: the pool keeps all of `a` (fee included) and pays out
 *   out = γ·a·y / (x + γ·a),  γ = 997/1000,
 * so afterwards x' = x + a and y' = y − out = x·y / (x + γ·a). Setting y'/x' = p:
 *   x·y / ((x + γa)(x + a)) = p   ⇔   γa² + (1 + γ)·x·a + x² − x·y/p = 0.
 * Times 1000:  997a² + 1997·x·a + 1000·(x² − x·y/p) = 0, whose positive root is
 *   a = (√(1997²x² − 4·997·1000·(x² − x·y/p)) − 1997x) / 1994
 *     = (√(9x² + 3 988 000 · x·y·pDen/pNum) − 1997x) / 1994.
 * The pool floors `out`, so the real price lands a hair above the target (never past it).
 */
export function inputToReachPrice(x: bigint, y: bigint, pNum: bigint, pDen: bigint): bigint {
  if (x <= 0n || y <= 0n || pNum <= 0n || pDen <= 0n) return 0n;
  // Already at or below the target: y/x <= pNum/pDen.
  if (y * pDen <= x * pNum) return 0n;
  const disc = 9n * x * x + (3_988_000n * x * y * pDen) / pNum;
  const a = (isqrt(disc) - 1997n * x) / 1994n;
  return a > 0n ? a : 0n;
}

/** (y/x) / (pNum/pDen) − 1, in parts per million. Positive: X is dearer in the pool. */
export function deviationPpm(x: bigint, y: bigint, pNum: bigint, pDen: bigint): bigint {
  return (y * pDen * 1_000_000n) / (x * pNum) - 1_000_000n;
}

/**
 * Market price of token X in token Y, raw units, from two USD prices (18-dec fixed point) and the
 * tokens' decimals: (usdX / 10^dx) / (usdY / 10^dy) = usdX·10^dy / (usdY·10^dx).
 */
export function marketRatio(
  usdX18: bigint,
  decimalsX: number,
  usdY18: bigint,
  decimalsY: number,
): { pNum: bigint; pDen: bigint } {
  return {
    pNum: usdX18 * 10n ** BigInt(decimalsY),
    pDen: usdY18 * 10n ** BigInt(decimalsX),
  };
}

/** USD value (18-dec) of `amount` raw units at `usd18` per whole token. */
export function usdValue18(amount: bigint, decimals: number, usd18: bigint): bigint {
  return (amount * usd18) / 10n ** BigInt(decimals);
}

/** Raw units worth `usd18` (18-dec USD) at `price18` per whole token. */
export function unitsForUsd18(usd18: bigint, decimals: number, price18: bigint): bigint {
  return (usd18 * 10n ** BigInt(decimals)) / price18;
}

/** The deadband edge as a ppm offset: band × (1 − inset). */
export function edgePpm(deadbandPct: number, edgeInset: number): bigint {
  return BigInt(Math.round(deadbandPct * 10_000 * (1 - edgeInset)));
}
