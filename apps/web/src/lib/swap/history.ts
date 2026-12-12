import type { Hash } from "viem";
import { readJson, writeJson } from "@/lib/safeStorage";

export type ActivityStatus = "pending" | "confirmed" | "failed";

export const ACTIVITY_KINDS = [
  "swap",
  "approve",
  "addLiquidity",
  "removeLiquidity",
  "wrap",
  "unwrap",
  "stake",
  "unstake",
  "harvest",
  "emergencyWithdraw",
  "faucet",
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export interface ActivityEntry {
  readonly hash: Hash;
  readonly chainId: number;
  readonly kind: ActivityKind;
  /** e.g. "Swap 100 USDC for 99.6 USDT" */
  readonly summary: string;
  readonly status: ActivityStatus;
  /** ms since epoch */
  readonly createdAt: number;
}

export const MAX_ACTIVITY = 50;

export function activityKey(chainId: number, account: string): string {
  return `aether.activity.${chainId}.${account.toLowerCase()}`;
}

function isEntry(x: unknown): x is ActivityEntry {
  if (!x || typeof x !== "object") return false;
  const o = x as Record<string, unknown>;
  return (
    typeof o.hash === "string" &&
    /^0x[0-9a-fA-F]{64}$/.test(o.hash) &&
    typeof o.chainId === "number" &&
    typeof o.kind === "string" &&
    (ACTIVITY_KINDS as readonly string[]).includes(o.kind) &&
    typeof o.summary === "string" &&
    (o.status === "pending" || o.status === "confirmed" || o.status === "failed") &&
    typeof o.createdAt === "number"
  );
}

/** Reads the list; anything malformed in storage is dropped rather than trusted. */
export function loadActivity(chainId: number, account: string): ActivityEntry[] {
  return (
    readJson(activityKey(chainId, account), (raw) =>
      Array.isArray(raw) ? raw.filter(isEntry) : undefined,
    ) ?? []
  );
}

/** Inserts or updates (by hash), newest first, capped at MAX_ACTIVITY; returns the new list. */
export function upsertActivity(
  list: readonly ActivityEntry[],
  entry: ActivityEntry,
): ActivityEntry[] {
  const rest = list.filter((e) => e.hash !== entry.hash);
  const existing = list.find((e) => e.hash === entry.hash);
  const merged = existing ? { ...existing, ...entry, createdAt: existing.createdAt } : entry;
  return [merged, ...rest].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_ACTIVITY);
}

export function saveActivity(
  chainId: number,
  account: string,
  list: readonly ActivityEntry[],
): void {
  writeJson(activityKey(chainId, account), list);
}

export function clearActivity(chainId: number, account: string): void {
  writeJson(activityKey(chainId, account), []);
}
