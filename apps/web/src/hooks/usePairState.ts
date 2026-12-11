import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { useConfig } from "wagmi";
import { readPairState } from "@/lib/liquidity/actions";
import { useChainDeployment } from "./useChainDeployment";

/** Reserves (oriented A/B), LP supply and the user's LP for a token pair; refreshed every 12 s. */
export function usePairState(
  tokenA: Address | undefined,
  tokenB: Address | undefined,
  account: Address | undefined,
) {
  const config = useConfig();
  const dep = useChainDeployment();
  return useQuery({
    queryKey: ["aether", "pairState", dep.chainId, tokenA, tokenB, account],
    queryFn: () => {
      if (!dep.isSupported || !tokenA || !tokenB) throw new Error("not ready");
      return readPairState(config, {
        chainId: dep.chainId,
        factory: dep.contracts.factory,
        tokenA,
        tokenB,
        account,
      });
    },
    enabled:
      dep.isSupported &&
      Boolean(tokenA && tokenB) &&
      tokenA?.toLowerCase() !== tokenB?.toLowerCase(),
    refetchInterval: 12_000,
  });
}
