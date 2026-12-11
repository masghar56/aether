/**
 * One way to send any contract write: simulate first (so a revert surfaces as a decodable error
 * before the wallet opens), then write the simulated request. Used by swap, approvals,
 * liquidity and wrap.
 */
import type { Hash } from "viem";
import type { Config } from "wagmi";
import { simulateContract, writeContract } from "wagmi/actions";

export type ContractWrite = Parameters<typeof simulateContract>[1];

export async function simulateAndSend(config: Config, params: ContractWrite): Promise<Hash> {
  const { request } = await simulateContract(config, params);
  return writeContract(config, request);
}
