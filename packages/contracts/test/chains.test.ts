import { expect } from "chai";
import { CHAINS, CHAIN_LIST, getChainById, resolveRpcUrl } from "../config/chains";

describe("chain config", () => {
  it("defines the 7 supported testnets with unique ids", () => {
    expect(CHAIN_LIST).to.have.length(7);
    expect(new Set(CHAIN_LIST.map((c) => c.id)).size).to.equal(7);
  });

  it("gives every chain a distinct https fallback RPC", () => {
    for (const c of CHAIN_LIST) {
      expect(c.fallbackRpcUrl, c.name).to.match(/^https:\/\//);
      expect(c.fallbackRpcUrl, c.name).to.not.equal(c.rpcUrl);
    }
  });

  it("looks chains up by id", () => {
    expect(getChainById(84532)?.key).to.equal("baseSepolia");
    expect(getChainById(1)).to.equal(undefined);
  });

  it("prefers env RPC overrides", () => {
    const url = resolveRpcUrl(CHAINS.sepolia, { SEPOLIA_RPC_URL: "https://example.test" });
    expect(url).to.equal("https://example.test");
    expect(resolveRpcUrl(CHAINS.sepolia, {})).to.equal(CHAINS.sepolia.rpcUrl);
  });
});
