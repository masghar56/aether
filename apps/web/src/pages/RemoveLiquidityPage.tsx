import { useSearchParams } from "react-router";
import { PickPositionHint, RemoveLiquidityPanel } from "@/features/liquidity/RemoveLiquidityPanel";
import { findDeployedPair } from "@/lib/liquidity/findPair";
import { useChainDeployment } from "@/hooks/useChainDeployment";

export default function RemoveLiquidityPage() {
  const [params] = useSearchParams();
  const dep = useChainDeployment();
  const pair = dep.isSupported
    ? findDeployedPair(dep.deployment.pairs, params.get("pair"))
    : undefined;
  return (
    <div className="mx-auto max-w-[30rem]">
      {pair ? (
        <RemoveLiquidityPanel key={`${dep.chainId}:${pair.address}`} pair={pair} />
      ) : (
        <PickPositionHint />
      )}
    </div>
  );
}
