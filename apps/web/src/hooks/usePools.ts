import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useConfig } from "wagmi";
import { fetchPoolsSnapshot } from "@/lib/pools/snapshot";
import { scanPoolLogs, type ScanProgress } from "@/lib/pools/scan";
import { useChainDeployment } from "./useChainDeployment";

export function usePoolsSnapshot() {
  const config = useConfig();
  const dep = useChainDeployment();
  return useQuery({
    queryKey: ["aether", "pools", dep.chainId],
    queryFn: () => {
      if (!dep.isSupported) throw new Error("not deployed");
      return fetchPoolsSnapshot(config, { chainId: dep.chainId, deployment: dep.deployment });
    },
    enabled: dep.isSupported,
    refetchInterval: 30_000,
  });
}

/** Swap/Sync history since the deploy block, with scan progress for the UI. */
export function usePoolActivity() {
  const config = useConfig();
  const dep = useChainDeployment();
  const [progress, setProgress] = useState<ScanProgress | undefined>();
  const query = useQuery({
    queryKey: ["aether", "poolLogs", dep.chainId],
    queryFn: ({ signal }) => {
      if (!dep.isSupported) throw new Error("not deployed");
      return scanPoolLogs(config, {
        chainId: dep.chainId,
        factory: dep.contracts.factory,
        pairs: dep.deployment.pairs.map((p) => p.address),
        fromBlock: dep.deployment.logScanFromBlock,
        onProgress: setProgress,
        signal,
      });
    },
    enabled: dep.isSupported,
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: 1,
  });
  return { ...query, progress };
}
