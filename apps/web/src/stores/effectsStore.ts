import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { safeStorage } from "@/lib/safeStorage";

export interface EffectsSettings {
  /**
   * "Reduce effects" (Settings): kills the starfield canvas and every ambient loop (aurora,
   * CTA sheen) for low-end machines. Functional transitions (modals, tabs, count-ups) stay.
   * prefers-reduced-motion is separate and stronger: it disables all of it.
   */
  reduceEffects: boolean;
  setReduceEffects: (on: boolean) => void;
}

export const EFFECTS_STORAGE_KEY = "aether.effects";

export const useEffectsSettings = create<EffectsSettings>()(
  persist(
    (set) => ({
      reduceEffects: false,
      setReduceEffects: (reduceEffects) => set({ reduceEffects }),
    }),
    {
      name: EFFECTS_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => safeStorage),
      partialize: (s) => ({ reduceEffects: s.reduceEffects }),
    },
  ),
);
