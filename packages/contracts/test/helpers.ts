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

/** Narrows away undefined, throwing with `what` in the message. */
export function defined<T>(x: T | undefined, what = "value"): T {
  if (x === undefined) throw new Error(`expected ${what} to be defined`);
  return x;
}

/** Awaits `p` and asserts it rejects with a message matching `re` (typed, unlike chai-as-promised). */
export async function expectRejection(p: Promise<unknown>, re: RegExp): Promise<void> {
  let error: unknown;
  try {
    await p;
  } catch (e) {
    error = e;
  }
  if (error === undefined) throw new Error(`expected a rejection matching ${re}, but it resolved`);
  const message = error instanceof Error ? error.message : String(error);
  if (!re.test(message)) throw new Error(`rejection "${message}" doesn't match ${re}`);
}
