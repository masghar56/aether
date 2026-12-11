import { ethers } from "hardhat";
import type { Signature } from "ethers";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import type { AetherPair } from "../typechain-types";

export const Q112 = 2n ** 112n;
export const MAX_UINT256 = 2n ** 256n - 1n;
export const MAX_UINT112 = 2n ** 112n - 1n;

/** floor(sqrt(n)) for bigint, via Newton's method. */
export function sqrt(n: bigint): bigint {
  if (n < 0n) throw new Error("sqrt of negative");
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

/** Off-chain mirror of AetherLibrary.getAmountOut (0.30% fee). */
export function getAmountOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint): bigint {
  const withFee = amountIn * 997n;
  return (withFee * reserveOut) / (reserveIn * 1000n + withFee);
}

/** UQ112x112 price of `num/den`, floored exactly like UQ112x112.encode(num).uqdiv(den). */
export function uqPrice(num: bigint, den: bigint): bigint {
  return (num * Q112) / den;
}

/**
 * Deterministic PRNG (mulberry32) so "random" tests are reproducible. Print the seed on failure
 * and you can replay the exact sequence.
 */
export function prng(seed: number) {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    /** Uniform integer in [0, n). */
    int: (n: number) => Math.floor(next() * n),
    /** Uniform bigint in [min, max], with ~1e-6 resolution of the span. */
    bigint: (min: bigint, max: bigint) =>
      min + ((max - min) * BigInt(Math.floor(next() * 1_000_000))) / 1_000_000n,
    bool: () => next() < 0.5,
  };
}

export interface PermitParams {
  owner: HardhatEthersSigner;
  spender: string;
  value: bigint;
  nonce: bigint;
  deadline: bigint;
}

/** EIP-712 domain of an Aether LP token, computed entirely off-chain. */
export async function lpDomain(pair: AetherPair) {
  const { chainId } = await ethers.provider.getNetwork();
  return {
    name: "Aether LP",
    version: "1",
    chainId,
    verifyingContract: await pair.getAddress(),
  };
}

const PERMIT_TYPES = {
  Permit: [
    { name: "owner", type: "address" },
    { name: "spender", type: "address" },
    { name: "value", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
};

/**
 * Signs an EIP-2612 permit for `pair`. `signer` defaults to `owner`; pass a different signer
 * to produce a signature from the wrong key.
 */
export async function signPermit(
  pair: AetherPair,
  p: PermitParams,
  signer: HardhatEthersSigner = p.owner,
): Promise<Signature> {
  const raw = await signer.signTypedData(await lpDomain(pair), PERMIT_TYPES, {
    owner: p.owner.address,
    spender: p.spender,
    value: p.value,
    nonce: p.nonce,
    deadline: p.deadline,
  });
  return ethers.Signature.from(raw);
}
