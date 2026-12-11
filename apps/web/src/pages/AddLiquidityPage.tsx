import { useSearchParams } from "react-router";
import { AddLiquidityPanel } from "@/features/liquidity/AddLiquidityPanel";
import { useChainDeployment } from "@/hooks/useChainDeployment";

export default function AddLiquidityPage() {
  const [params] = useSearchParams();
  const { chainId } = useChainDeployment();
  return (
    <div className="mx-auto max-w-[30rem]">
      {/* A different pair (link or chain) starts from empty inputs. */}
      <AddLiquidityPanel key={`${chainId}:${params.get("a")}:${params.get("b")}`} />
    </div>
  );
}
