import type { Address } from "viem";

/** A token the swap UI can hold: the chain's native currency or an ERC20. */
export type SwapToken =
  | {
      readonly kind: "native";
      /** Stable key for lists, storage and comparisons. */
      readonly id: "native";
      readonly symbol: string;
      readonly name: string;
      readonly decimals: number;
    }
  | {
      readonly kind: "erc20";
      readonly id: `0x${string}`; // lowercased address
      readonly address: Address;
      readonly symbol: string;
      readonly name: string;
      readonly decimals: number;
      /** false for a token pasted by address (not part of Aether's deployment). */
      readonly verified: boolean;
    };

export function erc20(
  address: Address,
  meta: { symbol: string; name: string; decimals: number },
  verified: boolean,
): SwapToken {
  return {
    kind: "erc20",
    id: address.toLowerCase() as `0x${string}`,
    address,
    symbol: meta.symbol,
    name: meta.name,
    decimals: meta.decimals,
    verified,
  };
}

export function nativeToken(currency: {
  symbol: string;
  name: string;
  decimals: number;
}): SwapToken {
  return { kind: "native", id: "native", ...currency };
}

/** The address a token has inside a router path: native becomes the wrapped native token. */
export function pathAddress(token: SwapToken, wrappedNative: Address): Address {
  return token.kind === "native" ? wrappedNative : token.address;
}

export function sameAddress(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** ETH ↔ WETH: same path address, so it's a wrap/unwrap, not a swap. */
export function isWrapPair(a: SwapToken, b: SwapToken, wrappedNative: Address): boolean {
  return a.id !== b.id && sameAddress(pathAddress(a, wrappedNative), pathAddress(b, wrappedNative));
}
