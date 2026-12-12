/** PURE: every farm action button's label/enabled state, and the emergency-withdraw gate. */
import type { ChainStatus } from "@/lib/swap/buttonState";

export type FarmBusy = "idle" | "signing" | "pending";

export type StakeAction = "connect" | "switchChain" | "approve" | "stake" | "unstake" | "none";

export interface FarmButtonState {
  readonly label: string;
  readonly action: StakeAction;
  readonly disabled: boolean;
}

/** Stake or unstake, depending on `mode`. Stake needs an LP allowance to the farm first. */
export function getFarmButtonState(p: {
  mode: "stake" | "unstake";
  connected: boolean;
  chain: ChainStatus;
  amount: bigint | undefined;
  /** Wallet LP for stake, staked LP for unstake. */
  available: bigint;
  allowanceCovers: boolean;
  approval: FarmBusy;
  tx: FarmBusy;
}): FarmButtonState {
  const off = (label: string): FarmButtonState => ({ label, action: "none", disabled: true });
  if (!p.connected) return { label: "Connect wallet", action: "connect", disabled: false };
  if (p.chain.kind !== "ok")
    return {
      label: p.chain.targetName ? `Switch to ${p.chain.targetName}` : "Switch network",
      action: "switchChain",
      disabled: false,
    };
  if (p.approval === "signing") return off("Confirm approval in your wallet…");
  if (p.approval === "pending") return off("Approving LP…");
  const verb = p.mode === "stake" ? "Stake" : "Unstake";
  if (p.tx === "signing") return off("Confirm in your wallet…");
  if (p.tx === "pending") return off(p.mode === "stake" ? "Staking…" : "Unstaking…");
  if (p.amount === undefined) return off("Invalid amount");
  if (p.amount === 0n) return off("Enter an amount");
  if (p.amount > p.available)
    return off(p.mode === "stake" ? "Not enough LP in your wallet" : "More than you have staked");
  if (p.mode === "stake" && !p.allowanceCovers)
    return { label: "Approve LP for the farm", action: "approve", disabled: false };
  return { label: verb, action: p.mode, disabled: false };
}

export function getHarvestState(p: { pending: bigint; busy: FarmBusy; connected: boolean }): {
  label: string;
  disabled: boolean;
} {
  if (p.busy === "signing") return { label: "Confirm…", disabled: true };
  if (p.busy === "pending") return { label: "Harvesting…", disabled: true };
  return { label: "Harvest", disabled: !p.connected || p.pending === 0n };
}

/**
 * Emergency withdraw forfeits pending rewards, so its confirm button stays disabled until the
 * user ticks the acknowledgement. Nothing staked → nothing to withdraw.
 */
export function getEmergencyConfirmState(p: {
  acknowledged: boolean;
  staked: bigint;
  busy: FarmBusy;
}): { label: string; disabled: boolean } {
  if (p.busy === "signing") return { label: "Confirm in your wallet…", disabled: true };
  if (p.busy === "pending") return { label: "Withdrawing…", disabled: true };
  if (p.staked === 0n) return { label: "Nothing staked", disabled: true };
  if (!p.acknowledged) return { label: "Tick the box to continue", disabled: true };
  return { label: "Withdraw and forfeit rewards", disabled: false };
}
