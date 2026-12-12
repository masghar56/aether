import { useEffect, useMemo } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Address } from "viem";
import { useBlockNumber, useConfig } from "wagmi";
import { readFarmUser } from "@/lib/farms/actions";
import { buildFarmRows } from "@/lib/farms/rows";
import { useChainDeployment } from "./useChainDeployment";
import { usePoolsSnapshot } from "./usePools";

/**
 * Every farm pool with the account's stake and pendingReward, re-read on every new block (one
 * batched call) so the pending ticker can re-anchor. Pool-level numbers come from the shared
 * pools snapshot, refreshed with it.
 */
export function useFarms(account: Address | undefined) {
  const config = useConfig();
  const queryClient = useQueryClient();
  const dep = useChainDeployment();
  const snapshot = usePoolsSnapshot();

  const user = useQuery({
    queryKey: ["aether", "farmUser", dep.chainId, account],
    queryFn: () => {
      if (!dep.isSupported || !account) throw new Error("not ready");
      return readFarmUser(config, { chainId: dep.chainId, deployment: dep.deployment, account });
    },
    enabled: dep.isSupported && Boolean(account),
    placeholderData: keepPreviousData,
    staleTime: Number.POSITIVE_INFINITY, // refreshed by block, below
  });

  const { data: blockNumber } = useBlockNumber({ chainId: dep.chainId, watch: dep.isSupported });
  useEffect(() => {
    if (blockNumber === undefined) return;
    void queryClient.invalidateQueries({ queryKey: ["aether", "farmUser", dep.chainId] });
    void queryClient.invalidateQueries({ queryKey: ["aether", "pools", dep.chainId] });
  }, [blockNumber, dep.chainId, queryClient]);

  const rows = useMemo(
    () =>
      dep.isSupported && snapshot.data
        ? buildFarmRows({ deployment: dep.deployment, snapshot: snapshot.data, user: user.data })
        : undefined,
    [dep, snapshot.data, user.data],
  );

  return {
    rows,
    snapshot,
    user,
    /** When the user query last resolved: the ticker's anchor time. */
    readAtMs: user.dataUpdatedAt,
  };
}
