import type { Address } from "viem";
import type { Config } from "wagmi";
import { readContracts } from "wagmi/actions";
import type { Deployment } from "@/generated";
import { aetherPairAbi, masterFarmAbi, testTokenAbi } from "@/generated/abis";

export interface PoolSnapshotRow {
  readonly address: Address;
  readonly label: string;
  readonly pid: number;
  readonly token0: Address;
  readonly token1: Address;
  readonly reserve0: bigint;
  readonly reserve1: bigint;
  readonly totalSupply: bigint;
  readonly allocPoint: bigint;
  /** LP staked in the farm for this pool. */
  readonly totalStaked: bigint;
}

export interface PoolsSnapshot {
  readonly rows: readonly PoolSnapshotRow[];
  readonly totalAllocPoint: bigint;
  readonly rewardPerBlock: bigint;
  /** AETH the farm still holds (it pays from a pre-funded balance). */
  readonly farmBalance: bigint;
}

/** Reserves, LP supply and farm state for every deployment pair, in one batched read. */
export async function fetchPoolsSnapshot(
  config: Config,
  p: { chainId: number; deployment: Deployment },
): Promise<PoolsSnapshot> {
  const { pairs, contracts, tokens } = p.deployment;
  const reward = tokens.find((t) => t.role === "reward");
  const perPair = pairs.flatMap((pair) => [
    {
      chainId: p.chainId,
      address: pair.address,
      abi: aetherPairAbi,
      functionName: "getReserves" as const,
    },
    {
      chainId: p.chainId,
      address: pair.address,
      abi: aetherPairAbi,
      functionName: "totalSupply" as const,
    },
    {
      chainId: p.chainId,
      address: contracts.farm,
      abi: masterFarmAbi,
      functionName: "poolInfo" as const,
      args: [BigInt(pair.pid)] as const,
    },
  ]);
  const results = await readContracts(config, {
    allowFailure: false,
    contracts: [
      ...perPair,
      {
        chainId: p.chainId,
        address: contracts.farm,
        abi: masterFarmAbi,
        functionName: "totalAllocPoint" as const,
      },
      {
        chainId: p.chainId,
        address: contracts.farm,
        abi: masterFarmAbi,
        functionName: "rewardPerBlock" as const,
      },
      {
        chainId: p.chainId,
        address: reward?.address ?? contracts.farm,
        abi: testTokenAbi,
        functionName: "balanceOf" as const,
        args: [contracts.farm] as const,
      },
    ],
  });
  const rows = pairs.map((pair, i) => {
    const reserves = results[i * 3] as readonly [bigint, bigint, number];
    // poolInfo: lpToken, allocPoint, lastRewardBlock, accRewardPerShare, totalStaked
    const info = results[i * 3 + 2] as readonly [Address, bigint, bigint, bigint, bigint];
    return {
      address: pair.address,
      label: pair.label,
      pid: pair.pid,
      token0: pair.token0,
      token1: pair.token1,
      reserve0: reserves[0],
      reserve1: reserves[1],
      totalSupply: results[i * 3 + 1] as bigint,
      allocPoint: info[1],
      totalStaked: info[4],
    };
  });
  const base = pairs.length * 3;
  return {
    rows,
    totalAllocPoint: results[base] as bigint,
    rewardPerBlock: results[base + 1] as bigint,
    farmBalance: reward ? (results[base + 2] as bigint) : 0n,
  };
}
