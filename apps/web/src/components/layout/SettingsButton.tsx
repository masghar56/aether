import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { Modal } from "@/components/ui/Modal";
import { SwapSettingsForm } from "@/features/swap/SwapSettingsForm";
import { EffectsSettings } from "./EffectsSettings";
import { cn } from "@/lib/cn";
import { useSwapSettings } from "@/stores/swapSettingsStore";

/** Trade settings (slippage, deadline, expert mode) + Reduce effects, reachable from the rail and the swap panel. */
export function SettingsButton({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const expert = useSwapSettings((s) => s.expertMode);
  return (
    <>
      <button
        type="button"
        aria-label={expert ? "Settings (expert mode on)" : "Settings"}
        onClick={() => setOpen(true)}
        className={cn(
          "relative flex size-10 items-center justify-center rounded-[var(--radius-control)] text-ink-muted hover:bg-panel-hover hover:text-ink",
          className,
        )}
      >
        <Icon name="settings" />
        {expert && (
          <span
            aria-hidden="true"
            className="absolute top-2 right-2 size-2 rounded-full bg-negative"
          />
        )}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Settings">
        <SwapSettingsForm />
        <EffectsSettings />
      </Modal>
    </>
  );
}
