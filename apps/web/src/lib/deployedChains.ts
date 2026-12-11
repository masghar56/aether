/**
 * The chains the app offers: exactly those with an exported deployment in src/generated.
 * A chain we haven't deployed to never appears in wagmi, the switcher, or anywhere else.
 */
import { defineChain, type Chain } from "viem";
import { deployments } from "@/generated";
import { ALL_CHAIN_META, pickPreferredChainId, type ChainMeta } from "./chainMeta";

export const DEPLOYED_CHAIN_IDS: readonly number[] = Object.keys(deployments).map(Number);

/** Deployed chains in display order. Deployments for chains with no metadata are skipped. */
export const DEPLOYED_CHAINS: readonly ChainMeta[] = ALL_CHAIN_META.filter((c) =>
  DEPLOYED_CHAIN_IDS.includes(c.id),
);

export const PREFERRED_DEPLOYED_CHAIN_ID = pickPreferredChainId(DEPLOYED_CHAIN_IDS);

export function toViemChain(meta: ChainMeta): Chain {
  return defineChain({
    id: meta.id,
    name: meta.name,
    nativeCurrency: meta.nativeCurrency,
    rpcUrls: { default: { http: [...meta.rpcUrls] } },
    blockExplorers: meta.explorer
      ? { default: { name: meta.explorer.name, url: meta.explorer.url } }
      : undefined,
    // With Multicall3, wagmi's readContracts batches reads into one eth_call. Without it (local
    // node) readContracts falls back to individual calls, which the http transport batches into
    // one JSON-RPC request.
    contracts: meta.multicall3 ? { multicall3: { address: meta.multicall3 } } : undefined,
    testnet: true,
  });
}
