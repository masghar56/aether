/**
 * Single source of truth for every testnet Aether supports.
 * Consumed by hardhat.config.ts (deploys) and, later, by apps/web (wallet/chain UI).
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
  /** Public fallback RPC. */
  readonly rpcUrl: string;
  readonly explorer: { readonly name: string; readonly url: string };
  readonly nativeCurrency: NativeCurrency;
  /** Brand accent used across the UI (hex). */
  readonly accent: `#${string}`;
  /** Where to get native gas for this testnet (shown by the deploy script and, later, the UI). */
  readonly faucets: readonly string[];
}

const native = (name: string, symbol: string): NativeCurrency => ({ name, symbol, decimals: 18 });

export const CHAINS = {
  sepolia: {
    key: "sepolia",
    id: 11155111,
    name: "Sepolia",
    rpcEnv: "SEPOLIA_RPC_URL",
    rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
    explorer: { name: "Etherscan", url: "https://sepolia.etherscan.io" },
    nativeCurrency: native("Sepolia Ether", "ETH"),
    accent: "#627EEA",
    faucets: ["https://cloud.google.com/application/web3/faucet/ethereum/sepolia"],
  },
  baseSepolia: {
    key: "baseSepolia",
    id: 84532,
    name: "Base Sepolia",
    rpcEnv: "BASE_SEPOLIA_RPC_URL",
    rpcUrl: "https://sepolia.base.org",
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
    rpcUrl: "https://rpc-amoy.polygon.technology",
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
    explorer: { name: "SnowTrace", url: "https://testnet.snowtrace.io" },
    nativeCurrency: native("Avalanche", "AVAX"),
    accent: "#E84142",
    faucets: ["https://core.app/tools/testnet-faucet/?subnet=c&token=c"],
  },
} as const satisfies Record<ChainKey, AetherChain>;

export const CHAIN_LIST: readonly AetherChain[] = Object.values(CHAINS);

export const CHAIN_IDS = CHAIN_LIST.map((c) => c.id);

export function getChainById(id: number): AetherChain | undefined {
  return CHAIN_LIST.find((c) => c.id === id);
}

/** Resolve the RPC for a chain: env override first, then the public default. */
export function resolveRpcUrl(
  chain: AetherChain,
  env: Record<string, string | undefined> = process.env,
): string {
  const fromEnv = env[chain.rpcEnv];
  return fromEnv && fromEnv.length > 0 ? fromEnv : chain.rpcUrl;
}
