import { describe, expect, it } from "vitest";
import { ALL_CHAIN_META, explorerAddressUrl, pickPreferredChainId } from "./chainMeta";

describe("chain metadata", () => {
  it("covers the 7 testnets plus local, each with a primary and fallback RPC (local: one)", () => {
    expect(ALL_CHAIN_META).toHaveLength(8);
    for (const c of ALL_CHAIN_META) expect(c.rpcUrls.length).toBe(c.isLocal ? 1 : 2);
  });

  it("prefers Sepolia, else the first deployed chain in display order", () => {
    expect(pickPreferredChainId([84532, 11155111])).toBe(11155111);
    expect(pickPreferredChainId([31337, 43113, 84532])).toBe(84532);
    expect(pickPreferredChainId([])).toBeUndefined();
  });

  it("builds explorer links, none for local", () => {
    expect(explorerAddressUrl(84532, "0xabc")).toBe("https://sepolia.basescan.org/address/0xabc");
    expect(explorerAddressUrl(31337, "0xabc")).toBeUndefined();
  });
});
