import type { Address } from "viem";
import { getDeployment, type Deployment } from "@/generated";
import { useActiveChainId } from "./useActiveChainId";

type DeployedToken = Deployment["tokens"][number];

export interface ChainDeployment {
  readonly chainId: number;
  readonly deployment: Deployment;
  readonly contracts: {
    readonly factory: Address;
    readonly router: Address;
    readonly weth: Address;
    readonly farm: Address;
  };
  readonly tokens: readonly DeployedToken[];
  readonly tokenBySymbol: Readonly<Record<string, DeployedToken | undefined>>;
}

export type ChainDeploymentResult =
  | ({ readonly isSupported: true } & ChainDeployment)
  | { readonly isSupported: false; readonly chainId: number };

const cache = new Map<number, ChainDeploymentResult>();

/** Built once per chain (deployments are static for the app's lifetime), so it's referentially stable. */
export function chainDeploymentFor(chainId: number): ChainDeploymentResult {
  const hit = cache.get(chainId);
  if (hit) return hit;
  const deployment = getDeployment(chainId);
  const result: ChainDeploymentResult = deployment
    ? {
        isSupported: true,
        chainId,
        deployment,
        contracts: deployment.contracts,
        tokens: deployment.tokens,
        tokenBySymbol: Object.fromEntries(deployment.tokens.map((t) => [t.symbol, t])),
      }
    : { isSupported: false, chainId };
  cache.set(chainId, result);
  return result;
}

/**
 * Typed Aether addresses for the active chain, or `isSupported: false` when there's no
 * deployment there (the chain banner offers a switch in that case).
 */
export function useChainDeployment(): ChainDeploymentResult {
  return chainDeploymentFor(useActiveChainId());
}
