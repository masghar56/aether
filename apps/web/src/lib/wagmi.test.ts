import { describe, expect, it } from "vitest";
import { ALL_CHAIN_META } from "./chainMeta";
import { buildTransports, buildWagmiConfig } from "./wagmi";
import { defineChain } from "viem";

const sepoliaMeta = ALL_CHAIN_META.find((c) => c.id === 11155111);
if (!sepoliaMeta) throw new Error("sepolia meta missing");
const sepolia = defineChain({
  id: sepoliaMeta.id,
  name: sepoliaMeta.name,
  nativeCurrency: sepoliaMeta.nativeCurrency,
  rpcUrls: { default: { http: [...sepoliaMeta.rpcUrls] } },
});

describe("buildWagmiConfig", () => {
  it("has injected + Coinbase connectors, and WalletConnect only with a project id", () => {
    const without = buildWagmiConfig([sepolia]);
    expect(without.connectors.map((c) => c.id)).toEqual(["injected", "coinbaseWalletSDK"]);
    const blank = buildWagmiConfig([sepolia], { walletConnectProjectId: "  " });
    expect(blank.connectors.map((c) => c.id)).not.toContain("walletConnect");
    const withWc = buildWagmiConfig([sepolia], { walletConnectProjectId: "abc123" });
    expect(withWc.connectors.map((c) => c.id)).toContain("walletConnect");
  });

  it("only knows the chains it was given", () => {
    expect(buildWagmiConfig([sepolia]).chains.map((c) => c.id)).toEqual([11155111]);
  });

  it("builds a fallback transport per chain over its primary and fallback RPCs", () => {
    const transports = buildTransports([sepolia]);
    const transport = transports[11155111];
    if (!transport) throw new Error("no transport");
    const t = transport({ chain: sepolia, retryCount: 0 });
    expect(t.config.type).toBe("fallback");
    expect(Object.keys(transports)).toEqual(["11155111"]);
  });
});
