import { describe, expect, it } from "vitest";
import { getAddButtonState, getRemoveButtonState } from "./buttonState";

const add = {
  connected: true,
  chain: { kind: "ok" } as const,
  symbolA: "USDC",
  symbolB: "USDT",
  sameToken: false,
  wrapPair: false,
  hasAmounts: true,
  poolLoading: false,
  insufficientA: false,
  insufficientB: false,
  firstDeposit: false,
  firstDepositAcknowledged: false,
  tooSmall: false,
  needsApprovalA: false,
  needsApprovalB: false,
  approvalA: "idle" as const,
  approvalB: "idle" as const,
  add: "idle" as const,
};

describe("add liquidity button", () => {
  it("sequences the approvals: A (1 of 2), then B (2 of 2), then add", () => {
    expect(getAddButtonState({ ...add, needsApprovalA: true, needsApprovalB: true }).label).toBe(
      "Approve USDC (1 of 2)",
    );
    expect(getAddButtonState({ ...add, needsApprovalB: true }).label).toBe("Approve USDT");
    expect(
      getAddButtonState({ ...add, needsApprovalA: false, needsApprovalB: true, approvalA: "idle" })
        .action,
    ).toBe("approveB");
    expect(getAddButtonState(add)).toMatchObject({ label: "Add liquidity", action: "add" });
  });
  it("first deposit needs the starting price confirmed, then says it creates the pool", () => {
    expect(getAddButtonState({ ...add, firstDeposit: true }).label).toBe(
      "Confirm the starting price above",
    );
    expect(
      getAddButtonState({ ...add, firstDeposit: true, firstDepositAcknowledged: true }).label,
    ).toBe("Create pool and add liquidity");
  });
  it("shows progress while approving / adding", () => {
    expect(getAddButtonState({ ...add, approvalA: "pending" })).toMatchObject({
      label: "Approving USDC…",
      loading: true,
    });
    expect(getAddButtonState({ ...add, add: "pending" })).toMatchObject({
      label: "Adding liquidity…",
      loading: true,
    });
  });
  it("blocks bad input with specific labels", () => {
    expect(getAddButtonState({ ...add, insufficientB: true }).label).toBe(
      "Insufficient USDT balance",
    );
    expect(getAddButtonState({ ...add, sameToken: true }).label).toBe("Pick two different tokens");
    expect(getAddButtonState({ ...add, tooSmall: true }).label).toBe(
      "Deposit too small to mint LP",
    );
  });
});

const rm = {
  connected: true,
  chain: { kind: "ok" } as const,
  liquidity: 10n,
  walletLp: 10n,
  allowanceCovers: false,
  permitFallback: false,
  signing: false,
  approval: "idle" as const,
  remove: "idle" as const,
};

describe("remove liquidity button", () => {
  it("defaults to permit: one signature, no approval transaction", () => {
    expect(getRemoveButtonState(rm)).toMatchObject({ label: "Sign and remove", action: "sign" });
  });
  it("skips the signature when the router is already approved", () => {
    expect(getRemoveButtonState({ ...rm, allowanceCovers: true })).toMatchObject({
      action: "remove",
    });
  });
  it("falls back to an LP approval after a declined signature", () => {
    expect(getRemoveButtonState({ ...rm, permitFallback: true })).toMatchObject({
      label: "Approve LP token (step 1 of 2)",
      action: "approveLp",
    });
  });
  it("says why it can't proceed", () => {
    expect(getRemoveButtonState({ ...rm, walletLp: 0n, liquidity: 0n }).label).toBe(
      "No LP tokens in your wallet",
    );
    expect(getRemoveButtonState({ ...rm, liquidity: 0n }).label).toBe("Choose an amount to remove");
    expect(getRemoveButtonState({ ...rm, signing: true }).loading).toBe(true);
  });
});
