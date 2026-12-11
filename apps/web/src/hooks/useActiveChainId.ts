import { useAccount, useChainId } from "wagmi";

/**
 * The chain the UI is "on": the wallet's chain when connected (even one we don't support),
 * otherwise the chain picked in the switcher (wagmi's config chain, persisted).
 */
export function useActiveChainId(): number {
  const { chainId: walletChainId, isConnected } = useAccount();
  const configChainId = useChainId();
  return isConnected && walletChainId !== undefined ? walletChainId : configChainId;
}
