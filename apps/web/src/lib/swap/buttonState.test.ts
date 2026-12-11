import { describe, expect, it } from "vitest";
import { getSwapButtonState, type SwapButtonInput } from "./buttonState";

const ready: SwapButtonInput = {
  connected: true,
  chain: { kind: "ok" },
  tokenInSymbol: "USDC",
  tokenOutSymbol: "USDT",
  isWrapPair: false,
  hasAmount: true,
  amountValid: true,
  quote: "ok",
  insufficientBalance: false,
  slippageValid: true,
  impactTier: "low",
  impactAccepted: false,
  expertMode: false,
  needsApproval: false,
  approval: "idle",
  swap: "idle",
};
const state = (patch: Partial<SwapButtonInput>) => getSwapButtonState({ ...ready, ...patch });

describe("swap button: every state has its own label", () => {
  it.each([
    [{ connected: false }, "Connect wallet", "connect"],
    [
      { chain: { kind: "wrongChain", targetName: "Sepolia" } },
      "Wrong network: switch to Sepolia",
      "switchChain",
    ],
    [
      { chain: { kind: "undeployed", chainName: "Polygon Amoy", targetName: "Sepolia" } },
      "Not on Polygon Amoy yet: switch to Sepolia",
      "switchChain",
    ],
    [{ tokenOutSymbol: undefined }, "Select a token", "selectToken"],
    [{ isWrapPair: true }, "Wrapping isn't a swap: pick another token", "none"],
    [{ hasAmount: false }, "Enter an amount", "none"],
    [{ amountValid: false }, "Enter a valid amount", "none"],
    [{ quote: "loading" }, "Finding the best price…", "none"],
    [{ quote: "noRoute" }, "No route for this pair", "none"],
    [{ quote: "insufficientLiquidity" }, "Not enough liquidity for this amount", "none"],
    [{ quote: "tooSmall" }, "Amount too small to swap", "none"],
    [{ quote: "error" }, "Couldn't get a price: retry", "retryQuote"],
    [{ insufficientBalance: true }, "Insufficient USDC balance", "none"],
    [{ slippageValid: false }, "Fix the slippage setting", "none"],
    [{ impactTier: "blocked" }, "Price impact too high", "none"],
    [{ impactTier: "high" }, "Accept the price impact to continue", "none"],
    [{ needsApproval: true }, "Approve USDC", "approve"],
    [{ approval: "signing" }, "Confirm the approval in your wallet…", "none"],
    [{ approval: "pending" }, "Approving USDC…", "none"],
    [{ swap: "signing" }, "Confirm the swap in your wallet…", "none"],
    [{ swap: "pending" }, "Swapping…", "none"],
    [{}, "Review swap", "review"],
    [{ expertMode: true }, "Swap", "swap"],
  ] as const)("%j → %s", (patch, label, action) => {
    const s = state(patch as Partial<SwapButtonInput>);
    expect(s.label).toBe(label);
    expect(s.action).toBe(action);
  });

  it("labels are unique across states", () => {
    // (spot check that no two distinct failure states share a label)
    const labels = [
      state({ quote: "noRoute" }).label,
      state({ quote: "insufficientLiquidity" }).label,
      state({ quote: "tooSmall" }).label,
      state({ insufficientBalance: true }).label,
      state({ chain: { kind: "wrongChain", targetName: "Sepolia" } }).label,
      state({ chain: { kind: "undeployed", chainName: "X", targetName: "Sepolia" } }).label,
    ];
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("only spins while work is actually happening", () => {
    expect(state({ quote: "loading" }).loading).toBe(true);
    expect(state({ swap: "pending" }).loading).toBe(true);
    for (const q of ["noRoute", "insufficientLiquidity", "tooSmall", "error"] as const) {
      expect(state({ quote: q }).loading).toBe(false);
    }
  });

  it("accepted high impact proceeds (red); expert mode bypasses the block", () => {
    expect(state({ impactTier: "high", impactAccepted: true })).toMatchObject({
      action: "review",
      tone: "danger",
    });
    expect(state({ impactTier: "blocked", expertMode: true })).toMatchObject({
      action: "swap",
      tone: "danger",
    });
  });

  it("checks the quote before asking to connect, so prices show while disconnected", () => {
    expect(state({ connected: false, quote: "noRoute" }).label).toBe("No route for this pair");
  });
});
