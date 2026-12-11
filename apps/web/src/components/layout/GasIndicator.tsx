import { useGasPrice } from "wagmi";
import { Icon } from "@/components/ui/Icon";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tooltip } from "@/components/ui/Tooltip";
import { useActiveChainId } from "@/hooks/useActiveChainId";
import { chainLabel } from "@/lib/chainMeta";
import { DEPLOYED_CHAIN_IDS } from "@/lib/deployedChains";
import { formatGwei } from "@/lib/format";

/** Live gas price of the active chain (eth_gasPrice), refreshed every 15 s. */
export function GasIndicator() {
  const chainId = useActiveChainId();
  const supported = DEPLOYED_CHAIN_IDS.includes(chainId);
  const { data, isLoading, isError } = useGasPrice({
    chainId,
    query: { enabled: supported, refetchInterval: 15_000 },
  });
  if (!supported) return null;
  return (
    <Tooltip content={`Current gas price on ${chainLabel(chainId)}`}>
      <button
        type="button"
        className="flex h-10 items-center gap-1.5 rounded-[var(--radius-control)] px-2 text-sm text-ink-muted hover:text-ink"
        aria-label={data !== undefined ? `Gas price ${formatGwei(data)} gwei` : "Gas price"}
      >
        <Icon name="gas" size={16} />
        {isLoading ? (
          <Skeleton className="h-4 w-10" />
        ) : isError || data === undefined ? (
          <span className="text-ink-subtle">—</span>
        ) : (
          <span className="num">{formatGwei(data)}</span>
        )}
        <span className="text-xs text-ink-subtle">gwei</span>
      </button>
    </Tooltip>
  );
}
