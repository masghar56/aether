import { useCallback } from "react";
import { useSwitchChain } from "wagmi";
import { getChainMeta } from "@/lib/chainMeta";
import { isUserRejection, walletErrorMessage } from "@/lib/walletErrors";
import { toast } from "@/stores/toastStore";

/**
 * switchChain with a wallet_addEthereumChain fallback. wagmi's injected connector catches the
 * "unrecognized chain" error (4902) and calls wallet_addEthereumChain itself; we hand it the
 * exact parameters from chains.ts (public RPCs, explorer) instead of letting it guess.
 * When disconnected, this just moves the app to that chain.
 */
export function useSwitchToChain(): {
  switchTo: (chainId: number) => void;
  pendingChainId: number | undefined;
} {
  const { switchChain, isPending, variables } = useSwitchChain();

  const switchTo = useCallback(
    (chainId: number) => {
      const meta = getChainMeta(chainId);
      switchChain(
        {
          chainId,
          addEthereumChainParameter: meta
            ? {
                chainName: meta.name,
                nativeCurrency: meta.nativeCurrency,
                rpcUrls: [...meta.rpcUrls],
                blockExplorerUrls: meta.explorer ? [meta.explorer.url] : undefined,
              }
            : undefined,
        },
        {
          onError: (error) => {
            if (isUserRejection(error)) toast.info("Network switch cancelled");
            else
              toast.error(
                `Couldn't switch to ${meta?.name ?? `chain ${chainId}`}`,
                walletErrorMessage(error),
              );
          },
        },
      );
    },
    [switchChain],
  );

  return { switchTo, pendingChainId: isPending ? variables?.chainId : undefined };
}
