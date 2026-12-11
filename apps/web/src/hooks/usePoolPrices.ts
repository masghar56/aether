import { useMemo } from "react";
import { useReadContracts } from "wagmi";
import { aetherPairAbi } from "@/generated/abis";
import { poolImpliedUsdPrices } from "@/lib/swap/prices";
import { useChainDeployment } from "./useChainDeployment";

const NO_PAIRS: readonly never[] = [];

/** Pool-implied USD prices by token id ("native" included), USDC = $1. */
export function usePoolPrices(): ReadonlyMap<string, number> {
  const dep = useChainDeployment();
  const pairs = dep.isSupported ? dep.deployment.pairs : NO_PAIRS;
  const reads = useReadContracts({
    allowFailure: true,
    contracts: pairs.map((p) => ({
      chainId: dep.chainId,
      address: p.address,
      abi: aetherPairAbi,
      functionName: "getReserves" as const,
    })),
    query: { enabled: pairs.length > 0, staleTime: 30_000 },
  });
  return useMemo(() => {
    if (!dep.isSupported) return new Map();
    const usdc = dep.tokenBySymbol.USDC;
    if (!usdc) return new Map();
    const pools = pairs.flatMap((p, i) => {
      const r = reads.data?.[i];
      if (!r || r.status !== "success") return [];
      const [reserve0, reserve1] = r.result as readonly [bigint, bigint, number];
      return [{ token0: p.token0, token1: p.token1, reserve0, reserve1 }];
    });
    const decimals = new Map(dep.tokens.map((t) => [t.address.toLowerCase(), t.decimals]));
    const prices = poolImpliedUsdPrices(pools, decimals, usdc.address);
    const weth = prices.get(dep.contracts.weth.toLowerCase());
    if (weth !== undefined) prices.set("native", weth);
    return prices;
  }, [dep, pairs, reads.data]);
}
