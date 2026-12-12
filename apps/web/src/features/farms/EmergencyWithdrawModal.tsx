import { useId, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { getEmergencyConfirmState, type FarmBusy } from "@/lib/farms/buttonState";
import { formatTokenAmount } from "@/lib/format";

/**
 * Emergency withdraw returns the LP at once and forfeits every pending reward. The confirm
 * button stays disabled until the user ticks that they understand (getEmergencyConfirmState).
 */
export function EmergencyWithdrawModal(p: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  label: string;
  staked: bigint;
  pending: bigint;
  rewardSymbol: string;
  rewardDecimals: number;
  busy: FarmBusy;
}) {
  const [acknowledged, setAcknowledged] = useState(false);
  const checkId = useId();
  const state = getEmergencyConfirmState({ acknowledged, staked: p.staked, busy: p.busy });
  const close = () => {
    setAcknowledged(false);
    p.onClose();
  };
  return (
    <Modal open={p.open} onClose={close} title={`Emergency withdraw: ${p.label}`}>
      <div className="flex flex-col gap-4 text-sm">
        <p>
          This returns your <span className="num">{formatTokenAmount(p.staked, 18)}</span> staked LP
          right away and <strong className="text-negative">forfeits all pending rewards</strong>:{" "}
          <span className="num">{formatTokenAmount(p.pending, p.rewardDecimals)}</span>{" "}
          {p.rewardSymbol} would be lost for good. Nothing is owed to you afterwards.
        </p>
        <p className="text-ink-muted">
          Use it only if a normal unstake fails. Unstake pays your rewards and returns the same LP.
        </p>
        <label htmlFor={checkId} className="flex items-start gap-3">
          <input
            id={checkId}
            type="checkbox"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
            className="mt-0.5 size-4 accent-[var(--color-negative)]"
          />
          <span>I understand my pending {p.rewardSymbol} rewards will be lost.</span>
        </label>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={state.disabled}
            onClick={() => {
              setAcknowledged(false);
              p.onConfirm();
            }}
          >
            {state.label}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
