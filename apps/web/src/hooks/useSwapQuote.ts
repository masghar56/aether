import { useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Address } from "viem";
import { useBlockNumber, useConfig } from "wagmi";
import { fetchSwapQuote, type SwapQuote } from "@/lib/swap/quote";
import type { TradeMode } from "@/lib/swap/routing";
import { pathAddress, type SwapToken } from "@/lib/swap/tokens";
import type { QuoteStatus } from "@/lib/swap/buttonState";
import { useChainDeployment } from "./useChainDeployment";
import { useDebouncedValue } from "./useDebouncedValue";

export const QUOTE_DEBOUNCE_MS = 250;

export interface UseSwapQuoteResult {
  status: QuoteStatus;
  quote: Extract<SwapQuote, { status: "ok" }> | undefined;
  /** Background refresh (new block) of an existing quote. */
  isRefreshing: boolean;
  retry: () => void;
}

/**
 * Best route + amounts for the current input, debounced 250 ms, re-quoted on every new block.
 * A changed input makes the previous request's query inactive; TanStack aborts its signal and
 * fetchSwapQuote stops at the next round trip, so stale results are never shown.
 */
export function useSwapQuote(p: {
  tokenIn: SwapToken | undefined;
  tokenOut: SwapToken | undefined;
  mode: TradeMode;
  amount: bigint | undefined;
}): UseSwapQuoteResult {
  const config = useConfig();
  const queryClient = useQueryClient();
  const dep = useChainDeployment();
  const input = useMemo(
    () => ({
      inId: p.tokenIn?.id,
      outId: p.tokenOut?.id,
      mode: p.mode,
      amount: p.amount?.toString(),
    }),
    [p.tokenIn?.id, p.tokenOut?.id, p.mode, p.amount],
  );
  const debounced = useDebouncedValue(input, QUOTE_DEBOUNCE_MS);
  const settled =
    debounced.inId === input.inId &&
    debounced.outId === input.outId &&
    debounced.mode === input.mode &&
    debounced.amount === input.amount;

  const request = useMemo(() => {
    if (!dep.isSupported || !p.tokenIn || !p.tokenOut || p.amount === undefined || !settled)
      return undefined;
    const weth = dep.contracts.weth;
    const mids: Address[] = [weth];
    for (const sym of ["USDC", "AETH"]) {
      const t = dep.tokenBySymbol[sym];
      if (t) mids.push(t.address);
    }
    return {
      chainId: dep.chainId,
      router: dep.contracts.router,
      factory: dep.contracts.factory,
      tokenIn: pathAddress(p.tokenIn, weth),
      tokenOut: pathAddress(p.tokenOut, weth),
      mode: p.mode,
      amount: p.amount,
      intermediates: mids,
      initCodeHash: dep.deployment.initCodeHash,
    };
  }, [dep, p.tokenIn, p.tokenOut, p.mode, p.amount, settled]);

  const query = useQuery({
    queryKey: [
      "aether",
      "quote",
      dep.chainId,
      request?.tokenIn,
      request?.tokenOut,
      request?.mode,
      request?.amount.toString(),
    ],
    queryFn: ({ signal }) => {
      if (!request) throw new Error("no request");
      return fetchSwapQuote(config, request, signal);
    },
    enabled: request !== undefined,
    staleTime: Number.POSITIVE_INFINITY, // refreshed by block, below
    retry: 1,
  });

  const { data: blockNumber } = useBlockNumber({
    chainId: dep.chainId,
    watch: request !== undefined,
  });
  useEffect(() => {
    if (blockNumber === undefined) return;
    void queryClient.invalidateQueries({ queryKey: ["aether", "quote", dep.chainId] });
  }, [blockNumber, dep.chainId, queryClient]);

  let status: QuoteStatus;
  if (!p.tokenIn || !p.tokenOut || p.amount === undefined) status = "idle";
  else if (!settled || query.isPending) status = "loading";
  else if (query.isError) status = "error";
  else status = query.data?.status ?? "loading";

  return {
    status,
    quote: status === "ok" && query.data?.status === "ok" ? query.data : undefined,
    isRefreshing: query.isFetching && !query.isPending,
    retry: () => void query.refetch(),
  };
}
