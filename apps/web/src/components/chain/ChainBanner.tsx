import { useAccount } from "wagmi";
import { useSwitchToChain } from "@/hooks/useSwitchToChain";
import { getChainBanner } from "@/lib/chainBanner";
import { DEPLOYED_CHAIN_IDS, PREFERRED_DEPLOYED_CHAIN_ID } from "@/lib/deployedChains";
import { ChainBannerView } from "./ChainBannerView";

/** Persistent while a connected wallet is on a chain without an Aether deployment. */
export function ChainBanner() {
  const { isConnected, chainId } = useAccount();
  const { switchTo, pendingChainId } = useSwitchToChain();
  const state = getChainBanner({
    isConnected,
    walletChainId: chainId,
    deployedChainIds: DEPLOYED_CHAIN_IDS,
    preferredChainId: PREFERRED_DEPLOYED_CHAIN_ID,
  });
  return (
    <ChainBannerView
      state={state}
      onSwitch={switchTo}
      switching={state.kind === "undeployed" && pendingChainId === state.target?.id}
    />
  );
}
