/**
 * MAX on the native currency must leave gas for the swap itself (and an approval-free retry).
 * Reserve = current gas price × 400k gas, about 2–3× a multi-hop swap, so a fee rise between
 * quoting and sending doesn't strand the user. Without a gas price, a flat 0.005 native.
 */
export const NATIVE_RESERVE_GAS = 400_000n;
export const FALLBACK_NATIVE_RESERVE = 5n * 10n ** 15n; // 0.005 (18 decimals)

export function nativeGasReserve(gasPrice: bigint | undefined): bigint {
  return gasPrice !== undefined && gasPrice > 0n
    ? gasPrice * NATIVE_RESERVE_GAS
    : FALLBACK_NATIVE_RESERVE;
}

export function maxNativeSpend(
  balance: bigint,
  gasPrice: bigint | undefined,
): { amount: bigint; reserve: bigint } {
  const reserve = nativeGasReserve(gasPrice);
  return { amount: balance > reserve ? balance - reserve : 0n, reserve };
}
