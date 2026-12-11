import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { Modal } from "@/components/ui/Modal";

/** Settings entry point. The settings themselves (slippage, deadline) arrive with Swap, phase 7. */
export function SettingsButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label="Settings"
        onClick={() => setOpen(true)}
        className="flex size-10 items-center justify-center rounded-[var(--radius-control)] text-ink-muted transition-colors hover:bg-panel-hover hover:text-ink"
      >
        <Icon name="settings" />
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Settings">
        <p className="rounded-xl border border-dashed border-line-strong p-4 text-sm text-ink-muted">
          Slippage tolerance and transaction deadline arrive with Swap in phase 7. Nothing to
          configure yet.
        </p>
      </Modal>
    </>
  );
}
