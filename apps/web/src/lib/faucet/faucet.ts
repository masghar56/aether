/**
 * PURE faucet logic: countdown formatting, the per-token claim button, and claim-all sequencing.
 * TestToken semantics (contracts/tokens/TestToken.sol): faucet() mints FAUCET_AMOUNT (1000 whole
 * tokens), once per 12 h per address; nextFaucetClaim(a) is the ready timestamp or 0 = ready now;
 * every mint respects MAX_SUPPLY.
 */
import type { ChainStatus } from "@/lib/swap/buttonState";

export const FAUCET_COOLDOWN_SEC = 12 * 60 * 60;

/** "hh:mm:ss" for a number of seconds (≥ 0, rounded up so it never shows 00:00:00 early). */
export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(s % 60)}`;
}

/**
 * Seconds until `readyAt` (chain time). `chainNowSec` is the chain's clock, not the browser's:
 * a local node whose time was advanced, or a wallet clock that's off, would otherwise skew it.
 */
export function secondsUntil(readyAt: bigint, chainNowSec: number): number {
  if (readyAt === 0n) return 0;
  return Math.max(0, Number(readyAt) - chainNowSec);
}

/** 0..1 of the cooldown elapsed, for the progress ring. 1 = ready. */
export function cooldownProgress(readyAt: bigint, chainNowSec: number): number {
  const left = secondsUntil(readyAt, chainNowSec);
  return Math.min(1, Math.max(0, 1 - left / FAUCET_COOLDOWN_SEC));
}

/** A claim that would push totalSupply past MAX_SUPPLY reverts (TestToken__MaxSupplyExceeded). */
export function capBlocksClaim(p: {
  totalSupply: bigint;
  maxSupply: bigint;
  faucetAmount: bigint;
}): boolean {
  return p.totalSupply + p.faucetAmount > p.maxSupply;
}

/** Fewer than 1% of the cap left: still claimable, but worth saying. */
export function nearCap(p: { totalSupply: bigint; maxSupply: bigint }): boolean {
  return p.maxSupply > 0n && (p.maxSupply - p.totalSupply) * 100n < p.maxSupply;
}

export type ClaimBusy = "idle" | "signing" | "pending";

export interface ClaimButtonState {
  readonly label: string;
  readonly disabled: boolean;
  readonly action: "connect" | "switchChain" | "claim" | "none";
  /** Why it's disabled, for the card. */
  readonly reason?: string;
}

export function getClaimButtonState(p: {
  connected: boolean;
  chain: ChainStatus;
  readyAt: bigint | undefined;
  chainNowSec: number;
  totalSupply: bigint | undefined;
  maxSupply: bigint | undefined;
  faucetAmount: bigint | undefined;
  busy: ClaimBusy;
  /** Claim-all is running: single buttons wait. */
  batchRunning?: boolean;
}): ClaimButtonState {
  const off = (label: string, reason?: string): ClaimButtonState => ({
    label,
    disabled: true,
    action: "none",
    reason,
  });
  if (!p.connected) return { label: "Connect wallet", disabled: false, action: "connect" };
  if (p.chain.kind !== "ok")
    return {
      label: p.chain.targetName ? `Switch to ${p.chain.targetName}` : "Switch network",
      disabled: false,
      action: "switchChain",
    };
  if (p.busy === "signing") return off("Confirm in your wallet…");
  if (p.busy === "pending") return off("Claiming…");
  if (p.readyAt === undefined || p.totalSupply === undefined || p.maxSupply === undefined)
    return off("Loading…");
  if (
    p.faucetAmount !== undefined &&
    capBlocksClaim({
      totalSupply: p.totalSupply,
      maxSupply: p.maxSupply,
      faucetAmount: p.faucetAmount,
    })
  )
    return off(
      "Supply cap reached",
      "This token has reached its 1,000,000,000 supply cap, so the faucet can't mint any more.",
    );
  const left = secondsUntil(p.readyAt, p.chainNowSec);
  if (left > 0)
    return off(
      `Ready in ${formatCountdown(left)}`,
      "You can claim each token once every 12 hours.",
    );
  if (p.batchRunning) return off("Waiting for claim all…");
  return { label: "Claim 1,000", disabled: false, action: "claim" };
}

// ─────────────────────────── claim all ───────────────────────────

export interface ClaimOneResult {
  readonly ok: boolean;
  /** The user declined in the wallet: stop the batch. */
  readonly rejected?: boolean;
}

export interface ClaimAllReport<K> {
  readonly succeeded: readonly K[];
  /** Sent but failed (reverted / not sent for another reason); the batch went on. */
  readonly failed: readonly K[];
  /** The one the user rejected; everything after it wasn't attempted. */
  readonly rejectedAt?: K;
  readonly notAttempted: readonly K[];
}

/**
 * Claims each key in order, one at a time (each waits for its receipt, so nonces never race).
 * A wallet rejection stops the batch; any other failure is recorded and the batch continues.
 */
export async function claimAllInSequence<K>(
  keys: readonly K[],
  claimOne: (key: K) => Promise<ClaimOneResult>,
  onProgress?: (p: { index: number; total: number; key: K }) => void,
): Promise<ClaimAllReport<K>> {
  const succeeded: K[] = [];
  const failed: K[] = [];
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i] as K;
    onProgress?.({ index: i + 1, total: keys.length, key });
    const r = await claimOne(key);
    if (r.ok) succeeded.push(key);
    else if (r.rejected)
      return { succeeded, failed, rejectedAt: key, notAttempted: keys.slice(i + 1) };
    else failed.push(key);
  }
  return { succeeded, failed, notAttempted: [] };
}

/** One sentence for the end of a claim-all run. */
export function describeClaimAll(r: ClaimAllReport<string>): string {
  const list = (xs: readonly string[]) => xs.join(", ");
  const parts: string[] = [];
  parts.push(r.succeeded.length > 0 ? `Claimed ${list(r.succeeded)}.` : "Nothing was claimed.");
  if (r.rejectedAt !== undefined)
    parts.push(
      `You declined ${r.rejectedAt}, so the rest${r.notAttempted.length > 0 ? ` (${list(r.notAttempted)})` : ""} wasn't sent.`,
    );
  if (r.failed.length > 0) parts.push(`${list(r.failed)} failed.`);
  return parts.join(" ");
}
