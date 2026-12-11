import { createConfig, createStorage, fallback, http, type Config, type Transport } from "wagmi";
import { coinbaseWallet, injected, walletConnect } from "wagmi/connectors";
import type { Chain } from "viem";

export const APP_NAME = "Aether";

/**
 * Each chain gets a fallback transport over its public RPCs (primary, then a second provider),
 * every one with JSON-RPC batching and retries. Ranking is off: order is preference.
 */
export function buildTransports(chains: readonly Chain[]): Record<number, Transport> {
  return Object.fromEntries(
    chains.map((c) => [
      c.id,
      fallback(
        c.rpcUrls.default.http.map((url) =>
          http(url, { batch: { wait: 16 }, retryCount: 3, retryDelay: 250 }),
        ),
        { retryCount: 1 },
      ),
    ]),
  );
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
      coinbaseWallet({ appName: APP_NAME }),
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
