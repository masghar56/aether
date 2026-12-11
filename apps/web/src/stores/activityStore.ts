import { create } from "zustand";
import {
  activityKey,
  loadActivity,
  saveActivity,
  upsertActivity,
  type ActivityEntry,
} from "@/lib/swap/history";

interface ActivityState {
  /** Lists by storage key (chainId + account), loaded lazily. */
  lists: Record<string, ActivityEntry[]>;
  ensureLoaded: (chainId: number, account: string) => void;
  record: (chainId: number, account: string, entry: ActivityEntry) => void;
}

export const useActivityStore = create<ActivityState>()((set, get) => ({
  lists: {},
  ensureLoaded: (chainId, account) => {
    const key = activityKey(chainId, account);
    if (get().lists[key]) return;
    set((s) => ({ lists: { ...s.lists, [key]: loadActivity(chainId, account) } }));
  },
  record: (chainId, account, entry) => {
    const key = activityKey(chainId, account);
    const current = get().lists[key] ?? loadActivity(chainId, account);
    const next = upsertActivity(current, entry);
    saveActivity(chainId, account, next);
    set((s) => ({ lists: { ...s.lists, [key]: next } }));
  },
}));

const EMPTY: ActivityEntry[] = [];

export function selectActivity(chainId: number, account: string | undefined) {
  return (s: ActivityState) =>
    account ? (s.lists[activityKey(chainId, account)] ?? EMPTY) : EMPTY;
}
