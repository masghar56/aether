import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getChainBanner } from "@/lib/chainBanner";
import { ChainBannerView } from "./ChainBannerView";

const wrongChain = getChainBanner({
  isConnected: true,
  walletChainId: 80002,
  deployedChainIds: [11155111],
  preferredChainId: 11155111,
});

describe("<ChainBannerView>", () => {
  it("renders nothing when there's no problem", () => {
    const { container } = render(
      <ChainBannerView state={{ kind: "none" }} onSwitch={vi.fn()} switching={false} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("explains the problem and switches in one click", async () => {
    const onSwitch = vi.fn();
    render(<ChainBannerView state={wrongChain} onSwitch={onSwitch} switching={false} />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Aether isn't deployed on Polygon Amoy — switch to Sepolia",
    );
    await userEvent.click(screen.getByRole("button", { name: "Switch to Sepolia" }));
    expect(onSwitch).toHaveBeenCalledWith(11155111);
  });

  it("shows a pending state while the wallet is switching", () => {
    render(<ChainBannerView state={wrongChain} onSwitch={vi.fn()} switching />);
    const button = screen.getByRole("button", { name: /Switching to Sepolia/ });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
  });

  it("offers no button when there's nowhere to switch to", () => {
    const state = getChainBanner({
      isConnected: true,
      walletChainId: 1,
      deployedChainIds: [],
      preferredChainId: undefined,
    });
    render(<ChainBannerView state={state} onSwitch={vi.fn()} switching={false} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Aether isn't deployed on chain 1");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
