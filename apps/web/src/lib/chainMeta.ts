/**
 * UI metadata for every chain the app could know about: the 7 testnets from chains.ts plus the
 * local hardhat node. Pure: doesn't look at which chains are deployed (see deployedChains.ts).
 */
import { CHAIN_LIST, LOCAL_CHAIN, type AetherChain } from "@aether/contracts/config/chains";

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

/** Sepolia is the preferred home chain; otherwise the first deployed chain in display order. */
export const PREFERRED_CHAIN_ID = 11155111;

export function pickPreferredChainId(deployedIds: readonly number[]): number | undefined {
  if (deployedIds.includes(PREFERRED_CHAIN_ID)) return PREFERRED_CHAIN_ID;
  return ALL_CHAIN_META.find((c) => deployedIds.includes(c.id))?.id;
}
