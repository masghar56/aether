import { useBlockNumber } from "wagmi";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { useActiveChainId } from "@/hooks/useActiveChainId";
import { chainLabel } from "@/lib/chainMeta";
import { DEPLOYED_CHAIN_IDS } from "@/lib/deployedChains";
import { LOCAL_CHAIN } from "@aether/contracts/config/chains";

const POLL_MS = 10_000;

/**
 * Says so when the active chain's RPC stops answering. Without it every panel would show its own
 * spinner or a blank, and nothing on Swap or Faucet would explain why. The fallback transport
 * has already tried every RPC for the chain before this shows.
 */
export function RpcBanner() {
  const chainId = useActiveChainId();
  const deployed = DEPLOYED_CHAIN_IDS.includes(chainId);
  const block = useBlockNumber({
    chainId,
    query: { enabled: deployed, refetchInterval: POLL_MS, retry: 1 },
  });
  if (!deployed || !block.isError) return null;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-negative/25 bg-negative-soft px-4 py-2.5 text-sm text-negative sm:px-6"
    >
      <Icon name="alert" className="shrink-0" />
      <p className="min-w-0 flex-1">
        Can't reach {chainLabel(chainId)}: its RPC isn't answering, so balances, quotes and pools
        can't load (a blank or a 0 here is not a real zero). Retrying every {POLL_MS / 1000} s.
        {chainId === LOCAL_CHAIN.id && " Is `pnpm dev:local` still running?"}
      </p>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => void block.refetch()}
        className="border-negative/40 text-negative hover:border-negative/70"
      >
        Retry now
      </Button>
    </div>
  );
}
