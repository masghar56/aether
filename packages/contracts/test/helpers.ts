import { ethers } from "hardhat";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";

/**
 * Returns the first `n` Hardhat signers as a non-optional tuple. Needed because
 * `noUncheckedIndexedAccess` types `(await ethers.getSigners())[0]` as possibly undefined.
 */
export async function getSigners<N extends number>(n: N): Promise<SignerTuple<N>> {
  const all = await ethers.getSigners();
  if (all.length < n) throw new Error(`need ${n} signers, have ${all.length}`);
  return all.slice(0, n) as SignerTuple<N>;
}

type SignerTuple<N extends number, Acc extends HardhatEthersSigner[] = []> = Acc["length"] extends N
  ? Acc
  : SignerTuple<N, [...Acc, HardhatEthersSigner]>;

/**
 * Checked element access (supports negative indices, like Array.prototype.at). Throws instead of
 * returning undefined, so tests don't need non-null assertions under `noUncheckedIndexedAccess`.
 */
export function at<T>(xs: readonly T[], i: number): T {
  const x = xs.at(i);
  if (x === undefined) throw new Error(`no element at index ${i} (length ${xs.length})`);
  return x;
}
