import { QueryClient } from "@tanstack/react-query";

/**
 * Chain data changes once per block (2–12 s on our chains), so reads are fresh for a few
 * seconds, then refetched when something needs them. Mutations (transactions) never retry:
 * re-sending a transaction is the user's decision.
 */
export const CHAIN_DATA_STALE_MS = 8_000;

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: CHAIN_DATA_STALE_MS,
        gcTime: 5 * 60_000,
        retry: 2,
        refetchOnWindowFocus: true,
      },
      mutations: { retry: 0 },
    },
  });
}
