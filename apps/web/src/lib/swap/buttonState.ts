import type { ImpactTier } from "./math";

/**
 * Everything the main swap button can say. Each blocked state has its own label; the only
 * spinners are for work that is actually in progress (quoting, signing, mining).
 */
export type SwapAction =
  | "connect"
  | "switchChain"
  | "selectToken"
  | "retryQuote"
  | "approve"
  | "review"
  | "swap"
  | "wrap"
  | "none";

export interface SwapButtonState {
  readonly label: string;
  readonly action: SwapAction;
  readonly disabled: boolean;
  readonly loading: boolean;
  readonly tone: "primary" | "danger" | "ghost";
}

export type ChainStatus =
  | { readonly kind: "ok" }
  /** A chain that isn't one of Aether's testnets at all (e.g. mainnet). */
  | { readonly kind: "wrongChain"; readonly targetName: string | undefined }
  /** One of our testnets, but nothing deployed there. */
  | {
      readonly kind: "undeployed";
      readonly chainName: string;
      readonly targetName: string | undefined;
    };

export type QuoteStatus =
  "idle" | "loading" | "ok" | "noRoute" | "insufficientLiquidity" | "tooSmall" | "error";

export interface SwapButtonInput {
  readonly connected: boolean;
  readonly chain: ChainStatus;
  readonly tokenInSymbol: string | undefined;
  readonly tokenOutSymbol: string | undefined;
  readonly isWrapPair: boolean;
  /** Something typed in either field. */
  readonly hasAmount: boolean;
  readonly amountValid: boolean;
  readonly quote: QuoteStatus;
  readonly insufficientBalance: boolean;
  readonly slippageValid: boolean;
  readonly impactTier: ImpactTier | undefined;
  readonly impactAccepted: boolean;
  readonly expertMode: boolean;
  readonly needsApproval: boolean;
  readonly approval: "idle" | "signing" | "pending";
  readonly swap: "idle" | "signing" | "pending";
}

const s = (
  label: string,
  action: SwapAction,
  opts: Partial<Pick<SwapButtonState, "disabled" | "loading" | "tone">> = {},
): SwapButtonState => ({
  label,
  action,
  disabled: opts.disabled ?? action === "none",
  loading: opts.loading ?? false,
  tone: opts.tone ?? "primary",
});

export function getSwapButtonState(i: SwapButtonInput): SwapButtonState {
  // A transaction in flight wins over everything else.
  if (i.swap === "signing") return s("Confirm the swap in your wallet…", "none", { loading: true });
  if (i.swap === "pending") return s("Swapping…", "none", { loading: true });
  if (i.approval === "signing")
    return s("Confirm the approval in your wallet…", "none", { loading: true });
  if (i.approval === "pending")
    return s(`Approving ${i.tokenInSymbol ?? "token"}…`, "none", { loading: true });

  if (i.chain.kind === "wrongChain") {
    return i.chain.targetName
      ? s(`Wrong network: switch to ${i.chain.targetName}`, "switchChain")
      : s("Wrong network", "none");
  }
  if (i.chain.kind === "undeployed") {
    return i.chain.targetName
      ? s(`Not on ${i.chain.chainName} yet: switch to ${i.chain.targetName}`, "switchChain")
      : s(`Aether isn't deployed on ${i.chain.chainName}`, "none");
  }
  if (!i.tokenInSymbol || !i.tokenOutSymbol)
    return s("Select a token", "selectToken", { disabled: false });
  if (i.isWrapPair)
    return s("Wrapping isn't a swap: open Wrap / Unwrap", "wrap", { tone: "ghost" });
  if (!i.hasAmount) return s("Enter an amount", "none");
  if (!i.amountValid) return s("Enter a valid amount", "none");

  switch (i.quote) {
    case "idle":
    case "loading":
      return s("Finding the best price…", "none", { loading: true });
    case "noRoute":
      return s("No route for this pair", "none");
    case "insufficientLiquidity":
      return s("Not enough liquidity for this amount", "none");
    case "tooSmall":
      return s("Amount too small to swap", "none");
    case "error":
      return s("Couldn't get a price: retry", "retryQuote", { tone: "ghost" });
    case "ok":
      break;
  }

  if (!i.connected) return s("Connect wallet", "connect");
  if (i.insufficientBalance) return s(`Insufficient ${i.tokenInSymbol} balance`, "none");
  if (!i.slippageValid) return s("Fix the slippage setting", "none");
  if (i.impactTier === "blocked" && !i.expertMode)
    return s("Price impact too high", "none", { tone: "danger" });
  if (i.impactTier === "high" && !i.impactAccepted && !i.expertMode) {
    return s("Accept the price impact to continue", "none", { tone: "danger" });
  }
  if (i.needsApproval) return s(`Approve ${i.tokenInSymbol}`, "approve");
  const danger = i.impactTier === "high" || i.impactTier === "blocked";
  return i.expertMode
    ? s("Swap", "swap", { tone: danger ? "danger" : "primary" })
    : s("Review swap", "review", { tone: danger ? "danger" : "primary" });
}
