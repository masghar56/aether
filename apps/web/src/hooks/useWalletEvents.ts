import { useEffect, useRef } from "react";
import { useAccount } from "wagmi";
import { chainLabel } from "@/lib/chainMeta";
import { truncateAddress } from "@/lib/format";
import { toast } from "@/stores/toastStore";

/**
 * Account and chain changes made *in the wallet* need no reload: wagmi updates its state and
 * every hook re-renders (query keys include address/chainId). This hook only tells the user
 * what changed. The first observation after (re)connecting is silent.
 */
export function useWalletEvents(): void {
  const { address, chainId, status } = useAccount();
  const prev = useRef<{ address?: string; chainId?: number }>({});

  useEffect(() => {
    if (status !== "connected" || !address) {
      prev.current = {};
      return;
    }
    const before = prev.current;
    if (before.address && before.address !== address) {
      toast.info("Account changed", `Now using ${truncateAddress(address)}`);
    } else if (
      before.chainId !== undefined &&
      chainId !== undefined &&
      before.chainId !== chainId
    ) {
      toast.info("Network changed", `Wallet is now on ${chainLabel(chainId)}`);
    }
    prev.current = { address, chainId };
  }, [address, chainId, status]);
}
