import { afterEach, describe, expect, it, vi } from "vitest";
import {
  activityKey,
  loadActivity,
  MAX_ACTIVITY,
  saveActivity,
  upsertActivity,
  type ActivityEntry,
} from "./history";

const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as const;
const entry = (n: number, patch: Partial<ActivityEntry> = {}): ActivityEntry => ({
  hash: hash(n),
  chainId: 31337,
  kind: "swap",
  summary: `swap ${n}`,
  status: "pending",
  createdAt: n,
  ...patch,
});
const ACCOUNT = "0xAbC0000000000000000000000000000000000001";

afterEach(() => window.localStorage.clear());

describe("activity history", () => {
  it("is keyed by chain and (lowercased) account and survives a reload", () => {
    saveActivity(31337, ACCOUNT, [entry(1)]);
    expect(window.localStorage.getItem(activityKey(31337, ACCOUNT.toLowerCase()))).not.toBeNull();
    expect(loadActivity(31337, ACCOUNT)).toEqual([entry(1)]);
    expect(loadActivity(11155111, ACCOUNT)).toEqual([]);
  });

  it("updates an entry in place by hash, keeping its original time", () => {
    const list = upsertActivity(
      [entry(1), entry(2)],
      entry(1, { status: "confirmed", createdAt: 999 }),
    );
    expect(list.map((e) => [e.hash, e.status, e.createdAt])).toEqual([
      [hash(2), "pending", 2],
      [hash(1), "confirmed", 1],
    ]);
  });

  it("keeps the newest MAX_ACTIVITY entries", () => {
    let list: ActivityEntry[] = [];
    for (let i = 1; i <= MAX_ACTIVITY + 5; i++) list = upsertActivity(list, entry(i));
    expect(list).toHaveLength(MAX_ACTIVITY);
    expect(list[0]?.createdAt).toBe(MAX_ACTIVITY + 5);
  });

  it("drops malformed stored data instead of trusting it", () => {
    window.localStorage.setItem(
      activityKey(31337, ACCOUNT),
      JSON.stringify([entry(1), { hash: "nope" }]),
    );
    expect(loadActivity(31337, ACCOUNT)).toEqual([entry(1)]);
    window.localStorage.setItem(activityKey(31337, ACCOUNT), "{not json");
    expect(loadActivity(31337, ACCOUNT)).toEqual([]);
  });

  it("never throws when storage does", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    expect(loadActivity(31337, ACCOUNT)).toEqual([]);
    expect(() => saveActivity(31337, ACCOUNT, [entry(1)])).not.toThrow();
  });
});
