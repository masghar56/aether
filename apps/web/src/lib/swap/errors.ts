import { isUserRejection } from "@/lib/walletErrors";

/** Finds a decoded custom-error name anywhere in a viem error's cause chain. */
export function revertErrorName(error: unknown): string | undefined {
  let e: unknown = error;
  for (let depth = 0; depth < 8 && e && typeof e === "object"; depth++) {
    const o = e as { data?: { errorName?: unknown }; cause?: unknown };
    if (typeof o.data?.errorName === "string") return o.data.errorName;
    e = o.cause;
  }
  return undefined;
}

/** Our custom errors (and the OZ/WETH ones a swap can hit) as plain sentences. */
const MESSAGES: Record<string, string> = {
  AetherRouter__Expired:
    "The deadline passed before the transaction was mined. Try again, or allow more time in settings.",
  AetherRouter__InsufficientOutputAmount:
    "The price moved beyond your slippage tolerance, so you'd receive less than your minimum. Nothing was swapped.",
  AetherRouter__ExcessiveInputAmount:
    "The price moved beyond your slippage tolerance, so this would cost more than your maximum. Nothing was swapped.",
  AetherRouter__InvalidPath: "This route isn't valid for this swap.",
  AetherLibrary__InvalidPath: "This route isn't valid for this swap.",
  AetherLibrary__PairNotFound: "A pool on this route doesn't exist.",
  AetherLibrary__InsufficientLiquidity: "The pool doesn't have enough liquidity for this amount.",
  AetherLibrary__InsufficientAmount: "The amount is too small to trade.",
  AetherLibrary__IdenticalAddresses: "You can't swap a token for itself.",
  AetherLibrary__ZeroAddress: "A token on this route has an invalid address.",
  AetherPair__InsufficientLiquidity: "The pool doesn't have enough liquidity for this amount.",
  AetherPair__InsufficientOutputAmount: "The amount is too small: it would produce nothing.",
  AetherPair__InsufficientInputAmount: "The amount is too small to trade.",
  AetherPair__K: "The pool rejected the trade because its balances didn't add up.",
  AetherPair__Locked: "The pool is busy with another operation. Try again.",
  TransferHelper__TransferFromFailed:
    "The router couldn't take your tokens. Check your balance and the approval.",
  TransferHelper__TransferFailed: "A token transfer on this route failed.",
  TransferHelper__NativeTransferFailed: "Sending the native currency to your address failed.",
  ERC20InsufficientBalance: "Your token balance is too low for this amount.",
  ERC20InsufficientAllowance: "The router isn't approved to spend this amount yet.",
  WETH9__InsufficientBalance: "Not enough wrapped balance for this amount.",
  WETH9__InsufficientAllowance: "The router isn't approved to spend this amount yet.",
  WETH9__NativeTransferFailed: "Sending the unwrapped native currency to your address failed.",
  // Liquidity (phase 8)
  AetherRouter__InsufficientAAmount:
    "The pool ratio moved beyond your slippage tolerance (first token). Nothing was deposited or withdrawn.",
  AetherRouter__InsufficientBAmount:
    "The pool ratio moved beyond your slippage tolerance (second token). Nothing was deposited or withdrawn.",
  AetherPair__InsufficientLiquidityMinted: "This deposit is too small to mint any LP tokens.",
  AetherPair__InsufficientLiquidityBurned: "This amount of LP is too small to withdraw anything.",
  AetherERC20__InvalidSignature: "The LP permit signature isn't valid for this pool and account.",
  AetherERC20__PermitExpired: "The LP permit signature expired. Sign again.",
  AetherERC20__InsufficientAllowance: "The router isn't approved to move these LP tokens yet.",
  AetherERC20__InsufficientBalance: "You don't hold that many LP tokens.",
  // Faucet (phase 9b)
  TestToken__MaxSupplyExceeded:
    "This token has reached its 1,000,000,000 supply cap, so nothing more can be minted.",
  // Farm (phase 9)
  MasterFarm__InsufficientStake: "You have less LP staked in this farm than that amount.",
  MasterFarm__InvalidPool: "This farm pool doesn't exist on this chain.",
  MasterFarm__DuplicatePool: "This LP token already has a farm pool.",
  MasterFarm__RewardTokenNotAllowed: "The reward token can't be staked in its own farm.",
  MasterFarm__ZeroAddress: "An address passed to the farm is empty.",
  ReentrancyGuardReentrantCall: "The farm is busy with another operation. Try again.",
  SafeERC20FailedOperation: "A token transfer to or from the farm failed.",
};

/** The decoded custom error's args, from the same cause chain as revertErrorName. */
export function revertErrorArgs(error: unknown): readonly unknown[] | undefined {
  let e: unknown = error;
  for (let depth = 0; depth < 8 && e && typeof e === "object"; depth++) {
    const o = e as { data?: { errorName?: unknown; args?: unknown }; cause?: unknown };
    if (typeof o.data?.errorName === "string")
      return Array.isArray(o.data.args) ? (o.data.args as unknown[]) : undefined;
    e = o.cause;
  }
  return undefined;
}

/** TestToken__CooldownActive(readyAt): says when, since the static sentence can't. */
export function describeCooldown(readyAt: bigint | undefined): string {
  const base = "You already claimed this token from the faucet in the last 12 hours.";
  if (readyAt === undefined) return base;
  const at = new Date(Number(readyAt) * 1000).toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
  });
  return `${base} It's ready again at ${at}.`;
}

/** One readable sentence for any swap/approve/quote failure. */
export function describeSwapError(error: unknown): string {
  if (isUserRejection(error)) return "You rejected the request in your wallet.";
  const name = revertErrorName(error);
  if (name === "TestToken__CooldownActive") {
    const arg = revertErrorArgs(error)?.[0];
    return describeCooldown(typeof arg === "bigint" ? arg : undefined);
  }
  if (name) return MESSAGES[name] ?? `The transaction would revert (${name}).`;
  if (error && typeof error === "object") {
    const o = error as { shortMessage?: unknown; message?: unknown };
    if (typeof o.shortMessage === "string") return o.shortMessage;
    if (typeof o.message === "string") return o.message.split("\n")[0] ?? "Unknown error.";
  }
  return "Something went wrong.";
}

export type QuoteFailure = "noRoute" | "insufficientLiquidity" | "tooSmall" | "error";

/** Why no candidate path could be quoted, from their revert reasons (worst news last). */
export function classifyQuoteFailures(errors: readonly unknown[]): QuoteFailure {
  const names = errors.map(revertErrorName);
  if (
    names.some(
      (n) =>
        n === "AetherLibrary__InsufficientLiquidity" || n === "AetherPair__InsufficientLiquidity",
    )
  ) {
    return "insufficientLiquidity";
  }
  if (names.some((n) => n === "AetherLibrary__InsufficientAmount")) return "tooSmall";
  if (names.length > 0 && names.every((n) => n === "AetherLibrary__PairNotFound")) return "noRoute";
  // Reverts we don't recognise vs RPC errors: an undecodable failure is an RPC problem.
  if (names.every((n) => n !== undefined)) return "noRoute";
  return "error";
}
