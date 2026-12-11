import { chainLabel } from "./chainMeta";

export type ChainBannerState =
  | { readonly kind: "none" }
  | {
      readonly kind: "undeployed";
      readonly chainId: number;
      readonly chainName: string;
      /** Where the one-click switch goes; undefined only if nothing at all is deployed. */
      readonly target: { readonly id: number; readonly name: string } | undefined;
      readonly message: string;
    };

export interface ChainBannerInput {
  readonly isConnected: boolean;
  /** The chain the *wallet* is on (useAccount().chainId), which may be one we don't support. */
  readonly walletChainId: number | undefined;
  readonly deployedChainIds: readonly number[];
  readonly preferredChainId: number | undefined;
}

/**
 * The persistent "wrong network" banner: shown only while a connected wallet sits on a chain
 * without an Aether deployment. Disconnected users can browse any deployed chain freely.
 */
export function getChainBanner(input: ChainBannerInput): ChainBannerState {
  const { isConnected, walletChainId, deployedChainIds, preferredChainId } = input;
  if (!isConnected || walletChainId === undefined) return { kind: "none" };
  if (deployedChainIds.includes(walletChainId)) return { kind: "none" };

  const chainName = chainLabel(walletChainId);
  const target =
    preferredChainId !== undefined
      ? { id: preferredChainId, name: chainLabel(preferredChainId) }
      : undefined;
  return {
    kind: "undeployed",
    chainId: walletChainId,
    chainName,
    target,
    message: target
      ? `Aether isn't deployed on ${chainName} — switch to ${target.name}`
      : `Aether isn't deployed on ${chainName}`,
  };
}
