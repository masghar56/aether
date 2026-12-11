import { describe, expect, it } from "vitest";
import { getChainBanner } from "./chainBanner";

const SEPOLIA = 11155111;
const BASE_SEPOLIA = 84532;
const LOCAL = 31337;

const base = {
  isConnected: true,
  deployedChainIds: [SEPOLIA, BASE_SEPOLIA],
  preferredChainId: SEPOLIA,
};

describe("getChainBanner", () => {
  it("shows nothing while disconnected, whatever the chain", () => {
    expect(getChainBanner({ ...base, isConnected: false, walletChainId: 1 })).toEqual({
      kind: "none",
    });
  });

  it("shows nothing while the wallet's chain is unknown (connecting)", () => {
    expect(getChainBanner({ ...base, walletChainId: undefined })).toEqual({ kind: "none" });
  });

  it("shows nothing on a deployed chain", () => {
    expect(getChainBanner({ ...base, walletChainId: BASE_SEPOLIA })).toEqual({ kind: "none" });
  });

  it("flags a supported testnet we haven't deployed to, offering the preferred chain", () => {
    const s = getChainBanner({ ...base, walletChainId: 80002 });
    expect(s).toEqual({
      kind: "undeployed",
      chainId: 80002,
      chainName: "Polygon Amoy",
      target: { id: SEPOLIA, name: "Sepolia" },
      message: "Aether isn't deployed on Polygon Amoy — switch to Sepolia",
    });
  });

  it("names chains it knows nothing about by id (e.g. mainnet)", () => {
    const s = getChainBanner({ ...base, walletChainId: 1 });
    expect(s.kind === "undeployed" && s.message).toBe(
      "Aether isn't deployed on chain 1 — switch to Sepolia",
    );
  });

  it("targets whatever is preferred when Sepolia isn't deployed", () => {
    const s = getChainBanner({
      isConnected: true,
      walletChainId: SEPOLIA,
      deployedChainIds: [LOCAL],
      preferredChainId: LOCAL,
    });
    expect(s.kind === "undeployed" && s.target).toEqual({ id: LOCAL, name: "Hardhat (local)" });
    expect(s.kind === "undeployed" && s.message).toBe(
      "Aether isn't deployed on Sepolia — switch to Hardhat (local)",
    );
  });

  it("has no switch target when nothing is deployed", () => {
    const s = getChainBanner({
      isConnected: true,
      walletChainId: SEPOLIA,
      deployedChainIds: [],
      preferredChainId: undefined,
    });
    expect(s).toMatchObject({ kind: "undeployed", target: undefined });
    expect(s.kind === "undeployed" && s.message).toBe("Aether isn't deployed on Sepolia");
  });
});
