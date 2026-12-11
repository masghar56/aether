/**
 * Chain-facing liquidity functions over a wagmi Config, shared by the hooks and the
 * integration tests. Writes go through simulateAndSend (lib/tx.ts).
 */
import { parseSignature, zeroAddress, type Address, type Hash } from "viem";
import type { Config } from "wagmi";
import { readContract, readContracts, signTypedData } from "wagmi/actions";
import type { Deployment } from "@/generated";
import { aetherFactoryAbi, aetherPairAbi, aetherRouterAbi, masterFarmAbi } from "@/generated/abis";
import { simulateAndSend, type ContractWrite } from "@/lib/tx";
import { sameAddress } from "@/lib/swap/tokens";
import type { AddLiquidityCall, PermitSig, RemoveLiquidityCall } from "./calls";

export interface PairState {
  /** undefined: the pair doesn't exist yet (addLiquidity will create it). */
  readonly pair: Address | undefined;
  readonly reserveA: bigint;
  readonly reserveB: bigint;
  readonly totalSupply: bigint;
  readonly userLp: bigint;
}

/** Reserves oriented to (tokenA, tokenB), plus LP supply and the user's LP balance. */
export async function readPairState(
  config: Config,
  p: { chainId: number; factory: Address; tokenA: Address; tokenB: Address; account?: Address },
): Promise<PairState> {
  const pair = await readContract(config, {
    chainId: p.chainId,
    address: p.factory,
    abi: aetherFactoryAbi,
    functionName: "getPair",
    args: [p.tokenA, p.tokenB],
  });
  if (pair === zeroAddress)
    return { pair: undefined, reserveA: 0n, reserveB: 0n, totalSupply: 0n, userLp: 0n };
  const [reserves, token0, totalSupply, userLp] = await readContracts(config, {
    allowFailure: false,
    contracts: [
      { chainId: p.chainId, address: pair, abi: aetherPairAbi, functionName: "getReserves" },
      { chainId: p.chainId, address: pair, abi: aetherPairAbi, functionName: "token0" },
      { chainId: p.chainId, address: pair, abi: aetherPairAbi, functionName: "totalSupply" },
      {
        chainId: p.chainId,
        address: pair,
        abi: aetherPairAbi,
        functionName: "balanceOf",
        args: [p.account ?? zeroAddress],
      },
    ],
  });
  const aIs0 = sameAddress(p.tokenA, token0);
  return {
    pair,
    reserveA: aIs0 ? reserves[0] : reserves[1],
    reserveB: aIs0 ? reserves[1] : reserves[0],
    totalSupply,
    userLp,
  };
}

function routerWrite(p: {
  chainId: number;
  router: Address;
  account: Address;
  call: AddLiquidityCall | RemoveLiquidityCall;
}): ContractWrite {
  // The call unions are correlated (functionName ↔ args) but TS can't follow that through the
  // spread; viem checks args against the ABI at runtime.
  return {
    chainId: p.chainId,
    account: p.account,
    address: p.router,
    abi: aetherRouterAbi,
    functionName: p.call.functionName,
    args: p.call.args,
    value: "value" in p.call ? p.call.value : undefined,
  } as ContractWrite;
}

export function sendAddLiquidity(
  config: Config,
  p: { chainId: number; router: Address; account: Address; call: AddLiquidityCall },
): Promise<Hash> {
  return simulateAndSend(config, routerWrite(p));
}

export function sendRemoveLiquidity(
  config: Config,
  p: { chainId: number; router: Address; account: Address; call: RemoveLiquidityCall },
): Promise<Hash> {
  return simulateAndSend(config, routerWrite(p));
}

/**
 * EIP-2612 permit for the pair's LP token, signed off-chain (no transaction). The domain is
 * the pair's own: name() ("Aether LP"), version "1", this chain, verifyingContract = pair.
 */
export async function signLpPermit(
  config: Config,
  p: {
    chainId: number;
    pair: Address;
    owner: Address;
    spender: Address;
    value: bigint;
    deadline: bigint;
  },
): Promise<PermitSig> {
  const [name, nonce] = await readContracts(config, {
    allowFailure: false,
    contracts: [
      { chainId: p.chainId, address: p.pair, abi: aetherPairAbi, functionName: "name" },
      {
        chainId: p.chainId,
        address: p.pair,
        abi: aetherPairAbi,
        functionName: "nonces",
        args: [p.owner],
      },
    ],
  });
  const signature = await signTypedData(config, {
    account: p.owner,
    domain: { name, version: "1", chainId: p.chainId, verifyingContract: p.pair },
    types: {
      Permit: [
        { name: "owner", type: "address" },
        { name: "spender", type: "address" },
        { name: "value", type: "uint256" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    },
    primaryType: "Permit",
    message: { owner: p.owner, spender: p.spender, value: p.value, nonce, deadline: p.deadline },
  });
  const { r, s, v, yParity } = parseSignature(signature);
  return { r, s, v: Number(v ?? BigInt(yParity + 27)) };
}

export interface PositionData {
  readonly pairIndex: number;
  readonly pair: Address;
  readonly pid: number;
  readonly walletLp: bigint;
  /** LP staked in MasterFarm for this pair's pid. */
  readonly stakedLp: bigint;
  readonly totalSupply: bigint;
  /** In the pair's token0/token1 order. */
  readonly reserve0: bigint;
  readonly reserve1: bigint;
}

/**
 * Every deployment pair's LP held by `account`: in the wallet *and* staked in the farm
 * (userInfo(pid).amount), so a staked position never disappears from view.
 */
export async function readPositions(
  config: Config,
  p: { chainId: number; deployment: Deployment; account: Address },
): Promise<PositionData[]> {
  const { pairs, contracts } = p.deployment;
  const results = await readContracts(config, {
    allowFailure: false,
    contracts: pairs.flatMap((pair) => [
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
        functionName: "totalSupply" as const,
      },
      {
        chainId: p.chainId,
        address: pair.address,
        abi: aetherPairAbi,
        functionName: "getReserves" as const,
      },
      {
        chainId: p.chainId,
        address: contracts.farm,
        abi: masterFarmAbi,
        functionName: "userInfo" as const,
        args: [BigInt(pair.pid), p.account] as const,
      },
    ]),
  });
  return pairs.map((pair, i) => {
    const walletLp = results[i * 4] as bigint;
    const totalSupply = results[i * 4 + 1] as bigint;
    const reserves = results[i * 4 + 2] as readonly [bigint, bigint, number];
    const user = results[i * 4 + 3] as readonly [bigint, bigint];
    return {
      pairIndex: i,
      pair: pair.address,
      pid: pair.pid,
      walletLp,
      stakedLp: user[0],
      totalSupply,
      reserve0: reserves[0],
      reserve1: reserves[1],
    };
  });
}
