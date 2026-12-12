import {
  createConfig,
  createConnector,
  createStorage,
  fallback,
  http,
  type Config,
  type CreateConnectorFn,
  type Transport,
} from "wagmi";
import { coinbaseWallet, injected, walletConnect } from "wagmi/connectors";
import type { Chain } from "viem";
import { LOCAL_CHAIN } from "@aether/contracts/config/chains";

export const APP_NAME = "Aether";

/**
 * Each chain gets a fallback transport over its public RPCs (primary, then a second provider),
 * every one with JSON-RPC batching and retries. Ranking is off: order is preference.
 *
 * The local node gets no retries: nothing there is transient, and Hardhat reports a contract
 * revert as JSON-RPC -32603, which viem treats as retryable (3 tries × backoff × 2 fallback
 * rounds ≈ 4 s per revert, measured on a quote). Public RPCs report reverts as code 3, which
 * viem doesn't retry.
 */
export function buildTransports(chains: readonly Chain[]): Record<number, Transport> {
  return Object.fromEntries(
    chains.map((c) => [
      c.id,
      c.id === LOCAL_CHAIN.id
        ? http(c.rpcUrls.default.http[0], { batch: { wait: 16 }, retryCount: 0 })
        : fallback(
            c.rpcUrls.default.http.map((url) =>
              http(url, { batch: { wait: 16 }, retryCount: 3, retryDelay: 250 }),
            ),
            { retryCount: 1 },
          ),
    ]),
  );
}

/**
 * Keeps an SDK-backed connector's SDK out of the first load. On mount, wagmi's reconnect calls
 * `getProvider()` and then `isAuthorized()` on every connector, and for Coinbase that downloads
 * its SDK (~100 kB gzipped). Until the user connects with it (or it was the last connector
 * used), `getProvider` refuses, which reconnect treats as "not this one", and `isAuthorized`
 * says no. Once `connect` is called the real methods run, SDK and all.
 */
export function onlyIfRecent(factory: CreateConnectorFn): CreateConnectorFn {
  return createConnector((config) => {
    const inner = factory(config);
    let armed = false;
    const isRecent = async () => (await config.storage?.getItem("recentConnectorId")) === inner.id;
    return {
      ...inner,
      // Generic in wagmi's type (withCapabilities); behaviour is a plain pass-through.
      connect: async function (this: typeof inner, params?: Parameters<typeof inner.connect>[0]) {
        armed = true;
        return inner.connect.call(this, params);
      } as unknown as typeof inner.connect,
      async getProvider(params) {
        if (!armed && !(await isRecent())) {
          throw new Error(`${inner.name} isn't loaded until it's selected`);
        }
        armed = true;
        return inner.getProvider.call(this, params);
      },
      async isAuthorized() {
        if (!armed && !(await isRecent())) return false;
        return inner.isAuthorized.call(this);
      },
    };
  }) as CreateConnectorFn;
}

export function buildWagmiConfig(
  chains: readonly [Chain, ...Chain[]],
  opts: { walletConnectProjectId?: string | undefined } = {},
): Config {
  const projectId = opts.walletConnectProjectId?.trim();
  return createConfig({
    chains,
    // EIP-6963: every extension wallet that announces itself becomes its own connector (with
    // its name and icon). `injected()` remains as the legacy window.ethereum path.
    multiInjectedProviderDiscovery: true,
    connectors: [
      injected({ shimDisconnect: true }),
      onlyIfRecent(coinbaseWallet({ appName: APP_NAME })),
      ...(projectId
        ? [
            walletConnect({
              projectId,
              showQrModal: true,
              metadata: {
                name: APP_NAME,
                description: "Multi-chain testnet DEX",
                url: window.location.origin,
                icons: [],
              },
            }),
          ]
        : []),
    ],
    transports: buildTransports(chains),
    // Persists the last connector + chain; WagmiProvider reconnects on mount.
    storage: createStorage({ storage: window.localStorage, key: "aether.wagmi" }),
  });
}
