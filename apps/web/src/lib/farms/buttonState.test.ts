import { describe, expect, it } from "vitest";
import { encodeEventTopics, encodeAbiParameters, type Log } from "viem";
import { masterFarmAbi } from "@/generated/abis";
import { readFarmOutcome } from "./actions";
import { getEmergencyConfirmState, getFarmButtonState, getHarvestState } from "./buttonState";

const ok = { kind: "ok" } as const;
const base = {
  mode: "stake" as const,
  connected: true,
  chain: ok,
  amount: 10n,
  available: 100n,
  allowanceCovers: true,
  approval: "idle" as const,
  tx: "idle" as const,
};

describe("stake / unstake button", () => {
  it("walks connect → switch → amount checks → approve → stake", () => {
    expect(getFarmButtonState({ ...base, connected: false }).action).toBe("connect");
    expect(
      getFarmButtonState({ ...base, chain: { kind: "wrongChain", targetName: "Sepolia" } }),
    ).toMatchObject({ action: "switchChain", label: "Switch to Sepolia" });
    expect(getFarmButtonState({ ...base, amount: 0n }).label).toBe("Enter an amount");
    expect(getFarmButtonState({ ...base, amount: undefined }).label).toBe("Invalid amount");
    expect(getFarmButtonState({ ...base, amount: 101n })).toMatchObject({
      label: "Not enough LP in your wallet",
      disabled: true,
    });
    expect(getFarmButtonState({ ...base, allowanceCovers: false }).action).toBe("approve");
    expect(getFarmButtonState(base)).toMatchObject({ action: "stake", disabled: false });
    expect(getFarmButtonState({ ...base, approval: "pending" }).label).toBe("Approving LP…");
    expect(getFarmButtonState({ ...base, tx: "pending" }).label).toBe("Staking…");
  });

  it("unstake needs no approval and is capped by the stake", () => {
    const u = { ...base, mode: "unstake" as const, allowanceCovers: false };
    expect(getFarmButtonState(u).action).toBe("unstake");
    expect(getFarmButtonState({ ...u, amount: 101n }).label).toBe("More than you have staked");
  });

  it("harvest is disabled with nothing pending", () => {
    expect(getHarvestState({ pending: 0n, busy: "idle", connected: true }).disabled).toBe(true);
    expect(getHarvestState({ pending: 1n, busy: "idle", connected: true }).disabled).toBe(false);
    expect(getHarvestState({ pending: 1n, busy: "idle", connected: false }).disabled).toBe(true);
  });
});

describe("emergency-withdraw confirmation gating", () => {
  it("stays disabled until the forfeit is acknowledged", () => {
    expect(getEmergencyConfirmState({ acknowledged: false, staked: 5n, busy: "idle" })).toEqual({
      label: "Tick the box to continue",
      disabled: true,
    });
    expect(getEmergencyConfirmState({ acknowledged: true, staked: 5n, busy: "idle" })).toEqual({
      label: "Withdraw and forfeit rewards",
      disabled: false,
    });
  });

  it("is disabled with nothing staked or while a tx is in flight", () => {
    expect(
      getEmergencyConfirmState({ acknowledged: true, staked: 0n, busy: "idle" }).disabled,
    ).toBe(true);
    expect(
      getEmergencyConfirmState({ acknowledged: true, staked: 5n, busy: "signing" }).disabled,
    ).toBe(true);
  });
});

describe("readFarmOutcome", () => {
  const farm = "0x00000000000000000000000000000000000000fa";
  const me = "0x00000000000000000000000000000000000000aa";
  const log = (
    eventName: "Harvest" | "RewardShortfall",
    args: Record<string, unknown>,
    data: `0x${string}`,
  ): Log =>
    ({
      address: farm,
      topics: encodeEventTopics({ abi: masterFarmAbi, eventName, args } as never),
      data,
      blockHash: null,
      blockNumber: null,
      logIndex: null,
      transactionHash: null,
      transactionIndex: null,
      removed: false,
    }) as Log;

  it("surfaces a RewardShortfall and what was actually paid", () => {
    const logs = [
      log(
        "RewardShortfall",
        { user: me },
        encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [100n, 40n]),
      ),
      log("Harvest", { user: me, pid: 0n }, encodeAbiParameters([{ type: "uint256" }], [40n])),
    ];
    expect(readFarmOutcome(logs, { farm, account: me })).toEqual({
      paid: 40n,
      shortfall: { requested: 100n, paid: 40n },
      emergencyAmount: undefined,
    });
  });

  it("ignores other users' and other contracts' events", () => {
    const other = "0x00000000000000000000000000000000000000bb";
    const logs = [
      log("Harvest", { user: other, pid: 0n }, encodeAbiParameters([{ type: "uint256" }], [7n])),
      {
        ...log("Harvest", { user: me, pid: 0n }, encodeAbiParameters([{ type: "uint256" }], [9n])),
        address: other,
      } as Log,
    ];
    expect(readFarmOutcome(logs, { farm, account: me }).paid).toBe(0n);
  });
});
