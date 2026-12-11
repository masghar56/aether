import type { Address } from "viem";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { safeStorage } from "@/lib/safeStorage";

export interface ImportedToken {
  readonly address: Address;
  readonly symbol: string;
  readonly name: string;
  readonly decimals: number;
}

export const MAX_RECENT_TOKENS = 4;

interface TokenPrefs {
  /** Recently picked token ids per chain, newest first. */
  recent: Record<number, string[]>;
  /** Tokens imported by address per chain (unverified). */
  imported: Record<number, ImportedToken[]>;
  pushRecent: (chainId: number, tokenId: string) => void;
  importToken: (chainId: number, token: ImportedToken) => void;
}

export const useTokenPrefs = create<TokenPrefs>()(
  persist(
    (set) => ({
      recent: {},
      imported: {},
      pushRecent: (chainId, tokenId) =>
        set((s) => ({
          recent: {
            ...s.recent,
            [chainId]: [tokenId, ...(s.recent[chainId] ?? []).filter((x) => x !== tokenId)].slice(
              0,
              MAX_RECENT_TOKENS,
            ),
          },
        })),
      importToken: (chainId, token) =>
        set((s) => {
          const list = s.imported[chainId] ?? [];
          if (list.some((t) => t.address.toLowerCase() === token.address.toLowerCase())) return s;
          return { imported: { ...s.imported, [chainId]: [...list, token] } };
        }),
    }),
    { name: "aether.tokens", version: 1, storage: createJSONStorage(() => safeStorage) },
  ),
);
