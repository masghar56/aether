import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { useConfig } from "wagmi";
import { readPositions } from "@/lib/liquidity/actions";
import { useChainDeployment } from "./useChainDeployment";

/** The account's LP in every deployment pair, wallet + farm-staked. */
export function usePositions(account: Address | undefined) {
  const config = useConfig();
  const dep = useChainDeployment();
  return useQuery({
    queryKey: ["aether", "positions", dep.chainId, account],
    queryFn: () => {
      if (!dep.isSupported || !account) throw new Error("not ready");
      return readPositions(config, { chainId: dep.chainId, deployment: dep.deployment, account });
    },
    enabled: dep.isSupported && Boolean(account),
    refetchInterval: 15_000,
  });
}
