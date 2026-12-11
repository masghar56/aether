/**
 * Transaction layer shared by the swap hooks and the integration tests: plain functions over a
 * wagmi Config. Every send is preceded by simulateContract, so a revert is caught (and decoded,
 * see errors.ts) before the wallet is ever asked to sign.
 */
import { maxUint256, type Address, type Hash, type TransactionReceipt } from "viem";
import type { Config } from "wagmi";
import {
  getPublicClient,
  readContract,
  simulateContract,
  waitForTransactionReceipt,
  writeContract,
} from "wagmi/actions";
import { aetherRouterAbi, testTokenAbi } from "@/generated/abis";
import type { SwapCall } from "./swapCall";

// Any ERC20: TestToken's ABI includes the standard allowance/approve/balanceOf.
const erc20Abi = testTokenAbi;

export async function readAllowance(
  config: Config,
  p: { chainId: number; token: Address; owner: Address; spender: Address },
): Promise<bigint> {
  return readContract(config, {
    chainId: p.chainId,
    address: p.token,
    abi: erc20Abi,
    functionName: "allowance",
    args: [p.owner, p.spender],
  });
}

export type ApprovalKind = "exact" | "unlimited";

export async function sendApprove(
  config: Config,
  p: {
    chainId: number;
    token: Address;
    spender: Address;
    amount: bigint;
    kind: ApprovalKind;
    account: Address;
  },
): Promise<Hash> {
  const { request } = await simulateContract(config, {
    chainId: p.chainId,
    account: p.account,
    address: p.token,
    abi: erc20Abi,
    functionName: "approve",
    args: [p.spender, p.kind === "unlimited" ? maxUint256 : p.amount],
  });
  return writeContract(config, request);
}

function routerArgs(p: { chainId: number; router: Address; call: SwapCall; account: Address }) {
  return {
    chainId: p.chainId,
    account: p.account,
    address: p.router,
    abi: aetherRouterAbi,
    functionName: p.call.functionName,
    args: p.call.args,
    value: p.call.value,
  } as const;
}

/** Throws the (decodable) revert if the swap would fail right now. */
export async function simulateSwap(
  config: Config,
  p: { chainId: number; router: Address; call: SwapCall; account: Address },
) {
  // The SwapCall union is correlated (functionName ↔ args) but TS can't see that through the
  // spread; viem validates args against the ABI at runtime anyway.
  return simulateContract(config, routerArgs(p) as Parameters<typeof simulateContract>[1]);
}

export async function sendSwap(
  config: Config,
  p: { chainId: number; router: Address; call: SwapCall; account: Address },
): Promise<Hash> {
  const { request } = await simulateSwap(config, p);
  return writeContract(config, request);
}

export async function estimateSwapGas(
  config: Config,
  p: { chainId: number; router: Address; call: SwapCall; account: Address },
): Promise<bigint> {
  const client = getPublicClient(config, { chainId: p.chainId });
  if (!client) throw new Error(`No client for chain ${p.chainId}`);
  const { chainId: _chainId, ...args } = routerArgs(p);
  // Same correlated-union limitation as simulateSwap.
  return client.estimateContractGas(args as Parameters<typeof client.estimateContractGas>[0]);
}

export async function waitForTx(
  config: Config,
  p: { chainId: number; hash: Hash },
): Promise<TransactionReceipt> {
  return waitForTransactionReceipt(config, { chainId: p.chainId, hash: p.hash });
}

/** Rough swap gas when it can't be estimated yet (e.g. before approval): base + per hop. */
export function heuristicSwapGas(hops: number): bigint {
  return 70_000n + 60_000n * BigInt(Math.max(1, hops));
}
