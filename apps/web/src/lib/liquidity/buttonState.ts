import type { ChainStatus } from "@/lib/swap/buttonState";

export interface ActionButton {
  readonly label: string;
  readonly action:
    | "connect"
    | "switchChain"
    | "selectToken"
    | "approveA"
    | "approveB"
    | "add"
    | "sign"
    | "approveLp"
    | "remove"
    | "none";
  readonly disabled: boolean;
  readonly loading: boolean;
}

const b = (label: string, action: ActionButton["action"], loading = false): ActionButton => ({
  label,
  action,
  disabled: action === "none",
  loading,
});

function chainButton(chain: ChainStatus): ActionButton | undefined {
  if (chain.kind === "wrongChain") {
    return chain.targetName
      ? b(`Wrong network: switch to ${chain.targetName}`, "switchChain")
      : b("Wrong network", "none");
  }
  if (chain.kind === "undeployed") {
    return chain.targetName
      ? b(`Not on ${chain.chainName} yet: switch to ${chain.targetName}`, "switchChain")
      : b(`Aether isn't deployed on ${chain.chainName}`, "none");
  }
  return undefined;
}

export type TxBusy = "idle" | "signing" | "pending";

/** Add liquidity: approvals are sequenced A then B, each skipped if the allowance covers it. */
export function getAddButtonState(i: {
  connected: boolean;
  chain: ChainStatus;
  symbolA: string | undefined;
  symbolB: string | undefined;
  sameToken: boolean;
  wrapPair: boolean;
  hasAmounts: boolean;
  poolLoading: boolean;
  insufficientA: boolean;
  insufficientB: boolean;
  firstDeposit: boolean;
  firstDepositAcknowledged: boolean;
  tooSmall: boolean;
  needsApprovalA: boolean;
  needsApprovalB: boolean;
  approvalA: TxBusy;
  approvalB: TxBusy;
  add: TxBusy;
}): ActionButton {
  if (i.add === "signing") return b("Confirm the deposit in your wallet…", "none", true);
  if (i.add === "pending") return b("Adding liquidity…", "none", true);
  const steps = (i.needsApprovalA ? 1 : 0) + (i.needsApprovalB ? 1 : 0);
  if (i.approvalA === "signing")
    return b(`Confirm the ${i.symbolA} approval in your wallet…`, "none", true);
  if (i.approvalA === "pending") return b(`Approving ${i.symbolA}…`, "none", true);
  if (i.approvalB === "signing")
    return b(`Confirm the ${i.symbolB} approval in your wallet…`, "none", true);
  if (i.approvalB === "pending") return b(`Approving ${i.symbolB}…`, "none", true);
  const chain = chainButton(i.chain);
  if (chain) return chain;
  if (!i.symbolA || !i.symbolB) return b("Select a token", "selectToken");
  if (i.sameToken) return b("Pick two different tokens", "none");
  if (i.wrapPair) return b("Native and wrapped native are the same asset", "none");
  if (!i.hasAmounts) return b("Enter an amount", "none");
  if (i.poolLoading) return b("Reading the pool…", "none", true);
  if (!i.connected) return b("Connect wallet", "connect");
  if (i.insufficientA) return b(`Insufficient ${i.symbolA} balance`, "none");
  if (i.insufficientB) return b(`Insufficient ${i.symbolB} balance`, "none");
  if (i.tooSmall) return b("Deposit too small to mint LP", "none");
  if (i.firstDeposit && !i.firstDepositAcknowledged)
    return b("Confirm the starting price above", "none");
  if (i.needsApprovalA)
    return b(`Approve ${i.symbolA}${steps === 2 ? " (1 of 2)" : ""}`, "approveA");
  if (i.needsApprovalB)
    return b(`Approve ${i.symbolB}${steps === 2 ? " (2 of 2)" : ""}`, "approveB");
  return b(i.firstDeposit ? "Create pool and add liquidity" : "Add liquidity", "add");
}

/**
 * Remove liquidity: by default one signature (EIP-2612 permit) + one transaction. If the
 * router is already approved for enough LP, no signature at all. If the user declined (or the
 * wallet can't sign), a separate LP approval first.
 */
export function getRemoveButtonState(i: {
  connected: boolean;
  chain: ChainStatus;
  liquidity: bigint;
  walletLp: bigint;
  allowanceCovers: boolean;
  permitFallback: boolean;
  signing: boolean;
  approval: TxBusy;
  remove: TxBusy;
}): ActionButton {
  if (i.remove === "signing") return b("Confirm the withdrawal in your wallet…", "none", true);
  if (i.remove === "pending") return b("Removing liquidity…", "none", true);
  if (i.signing) return b("Sign the permit in your wallet…", "none", true);
  if (i.approval === "signing") return b("Confirm the LP approval in your wallet…", "none", true);
  if (i.approval === "pending") return b("Approving LP token…", "none", true);
  const chain = chainButton(i.chain);
  if (chain) return chain;
  if (!i.connected) return b("Connect wallet", "connect");
  if (i.walletLp === 0n) return b("No LP tokens in your wallet", "none");
  if (i.liquidity === 0n) return b("Choose an amount to remove", "none");
  if (i.allowanceCovers) return b("Remove liquidity", "remove");
  if (i.permitFallback) return b("Approve LP token (step 1 of 2)", "approveLp");
  return b("Sign and remove", "sign");
}
