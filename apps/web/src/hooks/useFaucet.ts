import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { useConfig } from "wagmi";
import { readFaucetState } from "@/lib/faucet/actions";
import { useChainDeployment } from "./useChainDeployment";

/** Every TestToken's cooldown, balance and supply for `account` (one multicall). */
export function useFaucet(account: Address | undefined) {
  const config = useConfig();
  const dep = useChainDeployment();
  return useQuery({
    queryKey: ["aether", "faucet", dep.chainId, account],
    queryFn: () => {
      if (!dep.isSupported || !account) throw new Error("not ready");
      return readFaucetState(config, { chainId: dep.chainId, deployment: dep.deployment, account });
    },
    enabled: dep.isSupported && Boolean(account),
    refetchInterval: 30_000,
  });
}
