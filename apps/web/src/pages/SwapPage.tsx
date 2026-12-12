import { RecentActivity } from "@/features/swap/RecentActivity";
import { SwapWidget } from "@/features/swap/SwapWidget";
import { useChainDeployment } from "@/hooks/useChainDeployment";

export default function SwapPage() {
  const { chainId } = useChainDeployment();
  return (
    <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6 lg:grid-cols-[minmax(0,30rem)_minmax(0,1fr)] lg:items-start">
      {/* Keyed by chain: switching networks starts from that chain's default pair. */}
      <SwapWidget key={chainId} />
      <RecentActivity chainId={chainId} />
    </div>
  );
}
