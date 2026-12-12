/**
 * Chain-facing farm functions over a wagmi Config, shared by the hooks and the integration
 * tests. Pool-level state (allocPoint, totalStaked, rewardPerBlock, farm balance) comes from
 * the pools snapshot (lib/pools/snapshot.ts); this adds the per-user reads and the writes.
 */
import { parseEventLogs, type Address, type Hash, type Log } from "viem";
import type { Config } from "wagmi";
import { readContracts } from "wagmi/actions";
import type { Deployment } from "@/generated";
import { aetherPairAbi, masterFarmAbi } from "@/generated/abis";
import { sameAddress } from "@/lib/swap/tokens";
import { simulateAndSend } from "@/lib/tx";

export interface FarmUserRow {
  readonly pid: number;
  readonly pair: Address;
  /** LP staked (userInfo.amount). */
  readonly staked: bigint;
  readonly rewardDebt: bigint;
  /** pendingReward(pid, user) at the read block. Not what the farm can pay: see shortfall. */
  readonly pending: bigint;
  readonly walletLp: bigint;
  /** LP allowance from the user to the farm. */
  readonly allowance: bigint;
}

/** Every deployment pool's per-user state, in one batched read. */
export async function readFarmUser(
  config: Config,
  p: { chainId: number; deployment: Deployment; account: Address },
): Promise<FarmUserRow[]> {
  const { pairs, contracts } = p.deployment;
  const farm = contracts.farm;
  const results = await readContracts(config, {
    allowFailure: false,
    contracts: pairs.flatMap((pair) => [
      {
        chainId: p.chainId,
        address: farm,
        abi: masterFarmAbi,
        functionName: "userInfo" as const,
        args: [BigInt(pair.pid), p.account] as const,
      },
      {
        chainId: p.chainId,
        address: farm,
        abi: masterFarmAbi,
        functionName: "pendingReward" as const,
        args: [BigInt(pair.pid), p.account] as const,
      },
      {
        chainId: p.chainId,
        address: pair.address,
        abi: aetherPairAbi,
        functionName: "balanceOf" as const,
        args: [p.account] as const,
      },
      {
        chainId: p.chainId,
        address: pair.address,
        abi: aetherPairAbi,
        functionName: "allowance" as const,
        args: [p.account, farm] as const,
      },
    ]),
  });
  return pairs.map((pair, i) => {
    const user = results[i * 4] as readonly [bigint, bigint];
    return {
      pid: pair.pid,
      pair: pair.address,
      staked: user[0],
      rewardDebt: user[1],
      pending: results[i * 4 + 1] as bigint,
      walletLp: results[i * 4 + 2] as bigint,
      allowance: results[i * 4 + 3] as bigint,
    };
  });
}

export type FarmWrite =
  | { readonly fn: "deposit"; readonly pid: number; readonly amount: bigint }
  | { readonly fn: "withdraw"; readonly pid: number; readonly amount: bigint }
  | { readonly fn: "harvest"; readonly pid: number }
  | { readonly fn: "emergencyWithdraw"; readonly pid: number };

/** deposit / withdraw / harvest / emergencyWithdraw, simulated first (lib/tx.ts). */
export function sendFarmWrite(
  config: Config,
  p: { chainId: number; farm: Address; account: Address; write: FarmWrite },
): Promise<Hash> {
  const base = { chainId: p.chainId, account: p.account, address: p.farm, abi: masterFarmAbi };
  const w = p.write;
  const pid = BigInt(w.pid);
  switch (w.fn) {
    case "deposit":
    case "withdraw":
      return simulateAndSend(config, { ...base, functionName: w.fn, args: [pid, w.amount] });
    case "harvest":
    case "emergencyWithdraw":
      return simulateAndSend(config, { ...base, functionName: w.fn, args: [pid] });
  }
}

export interface FarmTxOutcome {
  /** AETH actually paid to the user by this tx (Harvest event; deposit/withdraw settle too). */
  readonly paid: bigint;
  /** Set when the farm couldn't pay in full: the rest is forfeited, not owed later. */
  readonly shortfall?: { readonly requested: bigint; readonly paid: bigint };
  /** LP returned by an emergency withdraw. */
  readonly emergencyAmount?: bigint;
}

/** What the farm's events in a receipt say happened to `account`. */
export function readFarmOutcome(
  logs: readonly Log[],
  p: { farm: Address; account: Address },
): FarmTxOutcome {
  const events = parseEventLogs({
    abi: masterFarmAbi,
    logs: logs.filter((l) => sameAddress(l.address, p.farm)) as Log[],
  });
  let paid = 0n;
  let shortfall: FarmTxOutcome["shortfall"];
  let emergencyAmount: bigint | undefined;
  for (const e of events) {
    if (e.eventName === "Harvest" && sameAddress(e.args.user, p.account)) paid += e.args.amount;
    if (e.eventName === "RewardShortfall" && sameAddress(e.args.user, p.account))
      shortfall = { requested: e.args.requested, paid: e.args.paid };
    if (e.eventName === "EmergencyWithdraw" && sameAddress(e.args.user, p.account))
      emergencyAmount = e.args.amount;
  }
  return { paid, shortfall, emergencyAmount };
}
