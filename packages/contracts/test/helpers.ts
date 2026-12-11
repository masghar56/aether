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
