/**
 * Single source of truth for every testnet Aether supports.
 * Consumed by hardhat.config.ts (deploys) and by apps/web (wagmi chains, chain switcher).
 * Must stay browser-safe: no Node imports, no process.env.
 */

export type ChainKey =
  | "sepolia"
  | "baseSepolia"
  | "arbitrumSepolia"
  | "optimismSepolia"
  | "polygonAmoy"
  | "bscTestnet"
  | "avalancheFuji";

export interface NativeCurrency {
  readonly name: string;
  readonly symbol: string;
  readonly decimals: 18;
}

export interface AetherChain {
  readonly key: ChainKey;
  readonly id: number;
  readonly name: string;
  /** Env var that overrides the default public RPC. */
  readonly rpcEnv: `${string}_RPC_URL`;
  /** Public default RPC (also what deploys use when the env override is unset). */
  readonly rpcUrl: string;
  /** Second public RPC from a different provider. The web app falls back to it. */
  readonly fallbackRpcUrl: string;
  readonly explorer: { readonly name: string; readonly url: string };
  readonly nativeCurrency: NativeCurrency;
  /** Brand accent used across the UI (hex). */
  readonly accent: `#${string}`;
  /** Where to get native gas for this testnet (shown by the deploy script and, later, the UI). */
  readonly faucets: readonly string[];
  /**
   * Chainlink USD price feeds (proxy addresses) on this chain, for the price keeper and the
   * market-price display (phase 13). Optional: a missing feed means that asset has no market
   * price here (the keeper skips its pools, the UI shows nothing). Decimals are read from the
   * feed, never assumed. See config/market.ts.
   */
  readonly priceFeeds?: Partial<Record<FeedAsset, `0x${string}`>>;
}

/** Assets with a Chainlink USD feed the keeper can use. */
export type FeedAsset = "ETH" | "BTC" | "LINK";

const native = (name: string, symbol: string): NativeCurrency => ({ name, symbol, decimals: 18 });

export const CHAINS = {
  sepolia: {
    key: "sepolia",
    id: 11155111,
    name: "Sepolia",
    rpcEnv: "SEPOLIA_RPC_URL",
    rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
    fallbackRpcUrl: "https://sepolia.gateway.tenderly.co",
    explorer: { name: "Etherscan", url: "https://sepolia.etherscan.io" },
    nativeCurrency: native("Sepolia Ether", "ETH"),
    accent: "#627EEA",
    faucets: ["https://cloud.google.com/application/web3/faucet/ethereum/sepolia"],
    // Chainlink proxies, each verified on-chain on 2026-12-13 (block 12330726) before being
    // added: description() is exactly "BTC / USD" / "ETH / USD" / "LINK / USD", decimals() 8,
    // latestRoundData() a sane price updated ~15 min earlier ($47,900 / $1,475 / $7.23).
    priceFeeds: {
      BTC: "0x1b44F3514812d835EB1BDB0acB33d3fA3351Ee43",
      ETH: "0x694AA1769357215DE4FAC081bf1f309aDC325306",
      LINK: "0xc59E3633BAAC79493d908e63626716e204A45EdF",
    },
  },
  baseSepolia: {
    key: "baseSepolia",
    id: 84532,
    name: "Base Sepolia",
    rpcEnv: "BASE_SEPOLIA_RPC_URL",
    rpcUrl: "https://sepolia.base.org",
    fallbackRpcUrl: "https://base-sepolia-rpc.publicnode.com",
    explorer: { name: "Basescan", url: "https://sepolia.basescan.org" },
    nativeCurrency: native("Sepolia Ether", "ETH"),
    accent: "#0052FF",
    faucets: ["https://docs.base.org/base-chain/tools/network-faucets"],
  },
  arbitrumSepolia: {
    key: "arbitrumSepolia",
    id: 421614,
    name: "Arbitrum Sepolia",
    rpcEnv: "ARBITRUM_SEPOLIA_RPC_URL",
    rpcUrl: "https://sepolia-rollup.arbitrum.io/rpc",
    fallbackRpcUrl: "https://arbitrum-sepolia-rpc.publicnode.com",
    explorer: { name: "Arbiscan", url: "https://sepolia.arbiscan.io" },
    nativeCurrency: native("Sepolia Ether", "ETH"),
    accent: "#28A0F0",
    faucets: ["https://faucet.quicknode.com/arbitrum/sepolia"],
  },
  optimismSepolia: {
    key: "optimismSepolia",
    id: 11155420,
    name: "Optimism Sepolia",
    rpcEnv: "OPTIMISM_SEPOLIA_RPC_URL",
    rpcUrl: "https://sepolia.optimism.io",
    fallbackRpcUrl: "https://optimism-sepolia-rpc.publicnode.com",
    explorer: { name: "Optimism Etherscan", url: "https://sepolia-optimism.etherscan.io" },
    nativeCurrency: native("Sepolia Ether", "ETH"),
    accent: "#FF0420",
    faucets: ["https://console.optimism.io/faucet"],
  },
  polygonAmoy: {
    key: "polygonAmoy",
    id: 80002,
    name: "Polygon Amoy",
    rpcEnv: "POLYGON_AMOY_RPC_URL",
    // The official rpc-amoy.polygon.technology didn't answer when checked (2026-12); it's the fallback.
    rpcUrl: "https://polygon-amoy-bor-rpc.publicnode.com",
    fallbackRpcUrl: "https://rpc-amoy.polygon.technology",
    explorer: { name: "PolygonScan", url: "https://amoy.polygonscan.com" },
    nativeCurrency: native("POL", "POL"),
    accent: "#8247E5",
    faucets: ["https://faucet.polygon.technology"],
  },
  bscTestnet: {
    key: "bscTestnet",
    id: 97,
    name: "BSC Testnet",
    rpcEnv: "BSC_TESTNET_RPC_URL",
    rpcUrl: "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
    fallbackRpcUrl: "https://bsc-testnet-rpc.publicnode.com",
    explorer: { name: "BscScan", url: "https://testnet.bscscan.com" },
    nativeCurrency: native("Test BNB", "tBNB"),
    accent: "#F0B90B",
    faucets: ["https://www.bnbchain.org/en/testnet-faucet"],
  },
  avalancheFuji: {
    key: "avalancheFuji",
    id: 43113,
    name: "Avalanche Fuji",
    rpcEnv: "AVALANCHE_FUJI_RPC_URL",
    rpcUrl: "https://api.avax-test.network/ext/bc/C/rpc",
    fallbackRpcUrl: "https://avalanche-fuji-c-chain-rpc.publicnode.com",
    explorer: { name: "SnowTrace", url: "https://testnet.snowtrace.io" },
    nativeCurrency: native("Avalanche", "AVAX"),
    accent: "#E84142",
    faucets: ["https://core.app/tools/testnet-faucet/?subnet=c&token=c"],
  },
} as const satisfies Record<ChainKey, AetherChain>;

export const CHAIN_LIST: readonly AetherChain[] = Object.values(CHAINS);

/**
 * Multicall3 at its canonical CREATE2 address. Verified to have code on all 7 testnets above
 * (eth_getCode, 2026-12). Not present on a fresh `hardhat node`.
 */
export const MULTICALL3_ADDRESS = "0xcA11bde05977b3631167028862bE2a173976CA11";

/**
 * The local `hardhat node` (chain 31337). Not one of the 7 supported testnets, so it isn't in
 * CHAINS/CHAIN_LIST; the web app only offers it when a local deployment was exported
 * (`export-abis --local`).
 */
export const LOCAL_CHAIN = {
  id: 31337,
  name: "Hardhat (local)",
  rpcUrl: "http://127.0.0.1:8545",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  accent: "#F5D547",
} as const;

export const CHAIN_IDS = CHAIN_LIST.map((c) => c.id);

export function getChainById(id: number): AetherChain | undefined {
  return CHAIN_LIST.find((c) => c.id === id);
}

/**
 * Resolve the RPC for a chain: env override first, then the public default. Node-side only
 * (deploys). `env` is explicit, not defaulted to process.env, so this module stays importable by
 * the browser bundle, and private RPC URLs from .env never reach it.
 */
export function resolveRpcUrl(chain: AetherChain, env: Record<string, string | undefined>): string {
  const fromEnv = env[chain.rpcEnv];
  return fromEnv && fromEnv.length > 0 ? fromEnv : chain.rpcUrl;
}
