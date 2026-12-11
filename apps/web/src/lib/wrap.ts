/** ETH ↔ WETH through WETH9 itself: deposit() wraps (payable), withdraw(amount) unwraps. */
export type WrapCall =
  | { functionName: "deposit"; args: readonly []; value: bigint }
  | { functionName: "withdraw"; args: readonly [bigint]; value?: undefined };

export function buildWrapCall(direction: "wrap" | "unwrap", amount: bigint): WrapCall {
  if (amount <= 0n) throw new Error("amount must be > 0");
  return direction === "wrap"
    ? { functionName: "deposit", args: [], value: amount }
    : { functionName: "withdraw", args: [amount] };
}
