import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useConfig } from "wagmi";
import { KEEPER_ADDRESSES } from "@aether/contracts/config/market";
import { getChainMeta } from "@/lib/chainMeta";
import { lastKeeperSwaps } from "@/lib/market/market";
import { fetchMarketPrices } from "@/lib/market/read";
import { useChainDeployment } from "./useChainDeployment";
import { usePoolActivity } from "./usePools";

/** Market USD prices for the active chain's tokens (Chainlink / $1 peg / synthetic AETH). */
export function useMarketPrices() {
  const config = useConfig();
  const dep = useChainDeployment();
  return useQuery({
    queryKey: ["aether", "market", dep.chainId],
    queryFn: () => {
      if (!dep.isSupported) throw new Error("not deployed");
      return fetchMarketPrices(config, {
        chainId: dep.chainId,
        deployment: dep.deployment,
        nativeSymbol: getChainMeta(dep.chainId)?.nativeCurrency.symbol ?? "ETH",
      });
    },
    enabled: dep.isSupported,
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: 1,
  });
}

/** Unix time of the keeper's latest swap per pair (lowercased), from the shared swap scan. */
export function useLastRebalanced(): { byPair: ReadonlyMap<string, number>; ready: boolean } {
  const dep = useChainDeployment();
  const activity = usePoolActivity();
  const byPair = useMemo(
    () => lastKeeperSwaps(activity.data?.swaps ?? [], KEEPER_ADDRESSES[dep.chainId]),
    [activity.data, dep.chainId],
  );
  return { byPair, ready: activity.data !== undefined };
}
