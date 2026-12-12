import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EmergencyWithdrawModal } from "./EmergencyWithdrawModal";

describe("EmergencyWithdrawModal", () => {
  it("states the forfeit plainly and only confirms after the acknowledgement", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(
      <EmergencyWithdrawModal
        open
        onClose={() => undefined}
        onConfirm={onConfirm}
        label="USDC/USDT"
        staked={10n ** 18n}
        pending={5n * 10n ** 18n}
        rewardSymbol="AETH"
        rewardDecimals={18}
        busy="idle"
      />,
    );
    expect(screen.getByText(/forfeits all pending rewards/)).toBeInTheDocument();
    expect(screen.getByText(/would be lost for good/)).toBeInTheDocument();
    const confirm = screen.getByRole("button", { name: "Tick the box to continue" });
    expect(confirm).toBeDisabled();
    await user.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();

    await user.click(screen.getByRole("checkbox", { name: /rewards will be lost/ }));
    await user.click(screen.getByRole("button", { name: "Withdraw and forfeit rewards" }));
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});
