import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import type { ChainBannerState } from "@/lib/chainBanner";

export interface ChainBannerViewProps {
  state: ChainBannerState;
  onSwitch: (chainId: number) => void;
  /** True while the one-click switch is waiting on the wallet. */
  switching: boolean;
}

/** Presentational half of the wrong-network banner (the logic lives in lib/chainBanner.ts). */
export function ChainBannerView({ state, onSwitch, switching }: ChainBannerViewProps) {
  if (state.kind === "none") return null;
  const { target } = state;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-warning/25 bg-warning-soft px-4 py-2.5 text-sm text-warning sm:px-6"
    >
      <Icon name="alert" className="shrink-0" />
      <p className="min-w-0 flex-1">{state.message}</p>
      {target && (
        <Button
          size="sm"
          variant="ghost"
          loading={switching}
          loadingLabel={`Switching to ${target.name}…`}
          onClick={() => onSwitch(target.id)}
          className="border-warning/40 text-warning hover:border-warning/70"
        >
          Switch to {target.name}
        </Button>
      )}
    </div>
  );
}
