/**
 * Chain-facing faucet functions over a wagmi Config, shared by the hook and the integration
 * tests. faucet() needs no approval; it goes through simulateAndSend like every write.
 */
import type { Address, Hash } from "viem";
import type { Config } from "wagmi";
import { getBlock, readContracts } from "wagmi/actions";
import type { Deployment } from "@/generated";
import { testTokenAbi } from "@/generated/abis";
import { simulateAndSend } from "@/lib/tx";

type DeployedToken = Deployment["tokens"][number];

/** TestTokens = every deployment token except the wrapped native (WETH9 has no faucet). */
export function faucetTokens(deployment: Deployment): DeployedToken[] {
  return deployment.tokens.filter((t) => t.role !== "wrappedNative");
}

export interface FaucetTokenState {
  readonly address: Address;
  readonly symbol: string;
  readonly name: string;
  readonly decimals: number;
  /** nextFaucetClaim: unix seconds, or 0n = claimable now. */
  readonly readyAt: bigint;
  readonly balance: bigint;
  readonly totalSupply: bigint;
  readonly maxSupply: bigint;
  readonly faucetAmount: bigint;
}

export interface FaucetState {
  readonly tokens: readonly FaucetTokenState[];
  /**
   * The chain clock's anchor: max(latest block timestamp, wall clock) at read time. A chain can be
   * ahead of the wall clock (a local node after evm_increaseTime), and an idle local node's latest
   * block can be hours old while the next block would be stamped "now".
   */
  readonly chainTimeSec: number;
  readonly readAtMs: number;
}

const PER_TOKEN = 5;

/** Cooldowns, balances and supply for every TestToken, in one multicall (+ the latest block). */
export async function readFaucetState(
  config: Config,
  p: { chainId: number; deployment: Deployment; account: Address },
): Promise<FaucetState> {
  const tokens = faucetTokens(p.deployment);
  const call = <
    F extends "nextFaucetClaim" | "balanceOf" | "totalSupply" | "MAX_SUPPLY" | "FAUCET_AMOUNT",
  >(
    address: Address,
    functionName: F,
  ) =>
    ({
      chainId: p.chainId,
      address,
      abi: testTokenAbi,
      functionName,
      ...(functionName === "nextFaucetClaim" || functionName === "balanceOf"
        ? { args: [p.account] as const }
        : {}),
    }) as const;
  const [results, block] = await Promise.all([
    readContracts(config, {
      allowFailure: false,
      contracts: tokens.flatMap((t) => [
        call(t.address, "nextFaucetClaim"),
        call(t.address, "balanceOf"),
        call(t.address, "totalSupply"),
        call(t.address, "MAX_SUPPLY"),
        call(t.address, "FAUCET_AMOUNT"),
      ]),
    }),
    getBlock(config, { chainId: p.chainId }),
  ]);
  const readAtMs = Date.now();
  const at = (i: number) => results[i] as bigint;
  return {
    tokens: tokens.map((t, i) => ({
      address: t.address,
      symbol: t.symbol,
      name: t.name,
      decimals: t.decimals,
      readyAt: at(i * PER_TOKEN),
      balance: at(i * PER_TOKEN + 1),
      totalSupply: at(i * PER_TOKEN + 2),
      maxSupply: at(i * PER_TOKEN + 3),
      faucetAmount: at(i * PER_TOKEN + 4),
    })),
    chainTimeSec: Math.max(Number(block.timestamp), Math.floor(readAtMs / 1000)),
    readAtMs,
  };
}

/** The chain's clock now, extrapolated from the last read. */
export function chainNow(state: Pick<FaucetState, "chainTimeSec" | "readAtMs">, nowMs: number) {
  return state.chainTimeSec + Math.max(0, nowMs - state.readAtMs) / 1000;
}

export function sendFaucetClaim(
  config: Config,
  p: { chainId: number; token: Address; account: Address },
): Promise<Hash> {
  return simulateAndSend(config, {
    chainId: p.chainId,
    account: p.account,
    address: p.token,
    abi: testTokenAbi,
    functionName: "faucet",
  });
}
