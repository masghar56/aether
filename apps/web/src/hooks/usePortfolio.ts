import { useQueries } from "@tanstack/react-query";
import type { Address } from "viem";
import { useConfig } from "wagmi";
import { getDeployment } from "@/generated";
import { chainLabel } from "@/lib/chainMeta";
import { DEPLOYED_CHAIN_IDS } from "@/lib/deployedChains";
import { CHAIN_TIMEOUT_MS, readChainPortfolio, withTimeout } from "@/lib/portfolio/read";
import type { ChainPortfolioResult } from "@/lib/portfolio/valuation";

/**
 * The account's portfolio on every deployed chain, one independent query per chain against
 * that chain's own RPC: no network switch, and a slow or dead chain neither blocks the others
 * nor turns into a silent $0 (it's "loading" or "error", and the page says so).
 */
export function usePortfolio(account: Address | undefined): ChainPortfolioResult[] {
  const config = useConfig();
  const results = useQueries({
    queries: DEPLOYED_CHAIN_IDS.map((chainId) => ({
      queryKey: ["aether", "portfolio", chainId, account],
      queryFn: () => {
        const deployment = getDeployment(chainId);
        if (!deployment || !account) throw new Error("not ready");
        return withTimeout(
          readChainPortfolio(config, { chainId, deployment, account }),
          CHAIN_TIMEOUT_MS,
          chainLabel(chainId),
        );
      },
      enabled: Boolean(account),
      retry: 1,
      refetchInterval: 30_000,
    })),
  });
  return DEPLOYED_CHAIN_IDS.map((chainId, i): ChainPortfolioResult => {
    const q = results[i];
    if (q?.data) return { chainId, status: "ok", portfolio: q.data };
    if (q?.isError) return { chainId, status: "error", error: q.error.message || "No response" };
    return { chainId, status: "loading" };
  });
}
