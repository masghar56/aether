import { describe, expect, it, vi } from "vitest";
import { createConnector, createStorage } from "wagmi";
import { mainnet } from "viem/chains";
import { onlyIfRecent } from "./wagmi";

/** A connector whose provider would be "the SDK": counts how often it's loaded. */
function fakeSdkConnector(load: () => void) {
  return createConnector(() => ({
    id: "fakeSdk",
    name: "Fake SDK wallet",
    type: "fakeSdk",
    async connect() {
      await this.getProvider();
      return { accounts: ["0x0000000000000000000000000000000000000001"], chainId: 1 } as never;
    },
    async disconnect() {},
    async getAccounts() {
      return [];
    },
    async getChainId() {
      return 1;
    },
    async getProvider() {
      load();
      return {};
    },
    async isAuthorized() {
      await this.getProvider();
      return true;
    },
    onAccountsChanged() {},
    onChainChanged() {},
    onDisconnect() {},
  }));
}

function setup(recent: string | undefined) {
  const load = vi.fn();
  const mem = new Map<string, string>();
  const storage = createStorage({
    storage: {
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => void mem.set(k, v),
      removeItem: (k) => void mem.delete(k),
    },
  });
  if (recent) mem.set("wagmi.recentConnectorId", JSON.stringify(recent));
  const connector = onlyIfRecent(fakeSdkConnector(load))({
    chains: [mainnet],
    // The wrapper never emits; a stub is enough.
    emitter: {
      uid: "fakeSdk",
      emit() {},
      on() {},
      off() {},
      once() {},
      listenerCount: () => 0,
    } as never,
    storage,
  });
  return { connector, load };
}

describe("onlyIfRecent (lazy wallet SDK)", () => {
  it("never loads the SDK on startup checks when another wallet (or none) was used last", async () => {
    const { connector, load } = setup("io.metamask");
    await expect(connector.getProvider()).rejects.toThrow(/isn't loaded until it's selected/);
    expect(await connector.isAuthorized()).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });

  it("loads it as soon as the user connects with it", async () => {
    const { connector, load } = setup(undefined);
    await connector.connect();
    expect(load).toHaveBeenCalled();
    await expect(connector.getProvider()).resolves.toEqual({});
  });

  it("reconnects normally when it was the last connector used", async () => {
    const { connector, load } = setup("fakeSdk");
    expect(await connector.isAuthorized()).toBe(true);
    expect(load).toHaveBeenCalled();
  });
});
