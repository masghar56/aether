import type { Address } from "viem";
import { maximumIn, minimumOut } from "./slippage";
import type { TradeMode } from "./routing";

type Path = readonly Address[];

/**
 * The six router swap functions, chosen by path shape × trade mode:
 *
 *              exact in                    exact out
 *   token→token swapExactTokensForTokens   swapTokensForExactTokens
 *   native→tok  swapExactETHForTokens      swapETHForExactTokens
 *   tok→native  swapExactTokensForETH      swapTokensForExactETH
 */
export type SwapCall =
  | {
      functionName: "swapExactTokensForTokens";
      args: readonly [bigint, bigint, Path, Address, bigint];
      value?: undefined;
    }
  | {
      functionName: "swapTokensForExactTokens";
      args: readonly [bigint, bigint, Path, Address, bigint];
      value?: undefined;
    }
  | {
      functionName: "swapExactETHForTokens";
      args: readonly [bigint, Path, Address, bigint];
      value: bigint;
    }
  | {
      functionName: "swapETHForExactTokens";
      args: readonly [bigint, Path, Address, bigint];
      value: bigint;
    }
  | {
      functionName: "swapExactTokensForETH";
      args: readonly [bigint, bigint, Path, Address, bigint];
      value?: undefined;
    }
  | {
      functionName: "swapTokensForExactETH";
      args: readonly [bigint, bigint, Path, Address, bigint];
      value?: undefined;
    };

export interface SwapCallParams {
  readonly mode: TradeMode;
  readonly path: Path;
  readonly nativeIn: boolean;
  readonly nativeOut: boolean;
  /** Quoted amounts (before slippage). */
  readonly amountIn: bigint;
  readonly amountOut: bigint;
  readonly slippageBps: number;
  readonly recipient: Address;
  /** Unix seconds. */
  readonly deadline: bigint;
}

export function buildSwapCall(p: SwapCallParams): SwapCall {
  if (p.nativeIn && p.nativeOut) throw new Error("native → native isn't a swap");
  const { path, recipient: to, deadline } = p;
  if (p.mode === "exactIn") {
    const min = minimumOut(p.amountOut, p.slippageBps);
    if (p.nativeIn)
      return {
        functionName: "swapExactETHForTokens",
        args: [min, path, to, deadline],
        value: p.amountIn,
      };
    if (p.nativeOut)
      return { functionName: "swapExactTokensForETH", args: [p.amountIn, min, path, to, deadline] };
    return {
      functionName: "swapExactTokensForTokens",
      args: [p.amountIn, min, path, to, deadline],
    };
  }
  const max = maximumIn(p.amountIn, p.slippageBps);
  // swapETHForExactTokens refunds whatever of `value` isn't needed.
  if (p.nativeIn)
    return {
      functionName: "swapETHForExactTokens",
      args: [p.amountOut, path, to, deadline],
      value: max,
    };
  if (p.nativeOut)
    return { functionName: "swapTokensForExactETH", args: [p.amountOut, max, path, to, deadline] };
  return { functionName: "swapTokensForExactTokens", args: [p.amountOut, max, path, to, deadline] };
}

/** How much of tokenIn the router may pull: the input itself, or its slippage maximum. */
export function spendAmount(p: Pick<SwapCallParams, "mode" | "amountIn" | "slippageBps">): bigint {
  return p.mode === "exactIn" ? p.amountIn : maximumIn(p.amountIn, p.slippageBps);
}

export function deadlineFromNow(minutes: number, nowMs = Date.now()): bigint {
  return BigInt(Math.floor(nowMs / 1000) + minutes * 60);
}
