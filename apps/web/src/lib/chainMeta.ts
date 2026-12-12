/**
 * UI metadata for every chain the app could know about: the 7 testnets from chains.ts plus the
 * local hardhat node. Pure: doesn't look at which chains are deployed (see deployedChains.ts).
 */
import {
  CHAIN_LIST,
  LOCAL_CHAIN,
  MULTICALL3_ADDRESS,
  type AetherChain,
} from "@aether/contracts/config/chains";

export interface ChainMeta {
  readonly id: number;
  readonly name: string;
  readonly accent: string;
  readonly nativeCurrency: {
    readonly name: string;
    readonly symbol: string;
    readonly decimals: 18;
  };
  /** Public RPCs in preference order (primary, then fallback). */
  readonly rpcUrls: readonly [string, ...string[]];
  readonly explorer: { readonly name: string; readonly url: string } | undefined;
  readonly faucets: readonly string[];
  readonly isLocal: boolean;
  /** Multicall3, when the chain has one (all public testnets; not a fresh hardhat node). */
  readonly multicall3: `0x${string}` | undefined;
}

function fromAetherChain(c: AetherChain): ChainMeta {
  return {
    id: c.id,
    name: c.name,
    accent: c.accent,
    nativeCurrency: c.nativeCurrency,
    rpcUrls: [c.rpcUrl, c.fallbackRpcUrl],
    explorer: c.explorer,
    faucets: c.faucets,
    isLocal: false,
    multicall3: MULTICALL3_ADDRESS,
  };
}

const LOCAL_META: ChainMeta = {
  id: LOCAL_CHAIN.id,
  name: LOCAL_CHAIN.name,
  accent: LOCAL_CHAIN.accent,
  nativeCurrency: LOCAL_CHAIN.nativeCurrency,
  rpcUrls: [LOCAL_CHAIN.rpcUrl],
  explorer: undefined,
  faucets: [],
  isLocal: true,
  // Placed at the canonical address by the local deploy (ensureLocalMulticall3), so local reads
  // batch into one eth_call exactly like on the public chains.
  multicall3: MULTICALL3_ADDRESS,
};

/** Display order: the testnets as listed in chains.ts, then local. */
export const ALL_CHAIN_META: readonly ChainMeta[] = [
  ...CHAIN_LIST.map(fromAetherChain),
  LOCAL_META,
];

export function getChainMeta(id: number | undefined): ChainMeta | undefined {
  return id === undefined ? undefined : ALL_CHAIN_META.find((c) => c.id === id);
}

/** A readable name for any chain id, including ones we know nothing about. */
export function chainLabel(id: number): string {
  return getChainMeta(id)?.name ?? `chain ${id}`;
}

export function explorerAddressUrl(chainId: number, address: string): string | undefined {
  const explorer = getChainMeta(chainId)?.explorer;
  return explorer ? `${explorer.url}/address/${address}` : undefined;
}

export function explorerTxUrl(chainId: number, hash: string): string | undefined {
  const explorer = getChainMeta(chainId)?.explorer;
  return explorer ? `${explorer.url}/tx/${hash}` : undefined;
}

/** Sepolia is the preferred home chain; otherwise the first deployed chain in display order. */
export const PREFERRED_CHAIN_ID = 11155111;

export function pickPreferredChainId(deployedIds: readonly number[]): number | undefined {
  if (deployedIds.includes(PREFERRED_CHAIN_ID)) return PREFERRED_CHAIN_ID;
  return ALL_CHAIN_META.find((c) => deployedIds.includes(c.id))?.id;
}
