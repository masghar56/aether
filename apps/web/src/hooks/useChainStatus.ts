import { useAccount } from "wagmi";
import { chainLabel, getChainMeta } from "@/lib/chainMeta";
import { DEPLOYED_CHAIN_IDS, PREFERRED_DEPLOYED_CHAIN_ID } from "@/lib/deployedChains";
import type { ChainStatus } from "@/lib/swap/buttonState";

/** Whether the connected wallet is on a chain we're deployed on (for action buttons). */
export function useChainStatus(): ChainStatus {
  const { isConnected, chainId } = useAccount();
  if (!isConnected || chainId === undefined || DEPLOYED_CHAIN_IDS.includes(chainId))
    return { kind: "ok" };
  const targetName =
    PREFERRED_DEPLOYED_CHAIN_ID !== undefined ? chainLabel(PREFERRED_DEPLOYED_CHAIN_ID) : undefined;
  const meta = getChainMeta(chainId);
  return meta
    ? { kind: "undeployed", chainName: meta.name, targetName }
    : { kind: "wrongChain", targetName };
}
