import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { safeStorage } from "@/lib/safeStorage";
import { DEFAULT_DEADLINE_MIN, DEFAULT_SLIPPAGE_BPS } from "@/lib/swap/slippage";

export interface SwapSettings {
  /** Active slippage in bps (a preset or a valid custom value). */
  slippageBps: number;
  /** What's typed in the custom field ("" when a preset is active). */
  customSlippage: string;
  deadlineMin: number;
  /** Skips the review step and allows > 15% price impact. */
  expertMode: boolean;
  setSlippageBps: (bps: number) => void;
  setCustomSlippage: (input: string, bps: number | undefined) => void;
  setDeadlineMin: (minutes: number) => void;
  setExpertMode: (on: boolean) => void;
  reset: () => void;
}

const DEFAULTS = {
  slippageBps: DEFAULT_SLIPPAGE_BPS,
  customSlippage: "",
  deadlineMin: DEFAULT_DEADLINE_MIN,
  expertMode: false,
};

export const useSwapSettings = create<SwapSettings>()(
  persist(
    (set) => ({
      ...DEFAULTS,
      setSlippageBps: (bps) => set({ slippageBps: bps, customSlippage: "" }),
      // An invalid custom value is kept as typed (to show the error) but doesn't replace the
      // active slippage.
      setCustomSlippage: (input, bps) =>
        set((s) => ({ customSlippage: input, slippageBps: bps ?? s.slippageBps })),
      setDeadlineMin: (deadlineMin) => set({ deadlineMin }),
      setExpertMode: (expertMode) => set({ expertMode }),
      reset: () => set(DEFAULTS),
    }),
    {
      name: "aether.swapSettings",
      version: 1,
      storage: createJSONStorage(() => safeStorage),
      partialize: (s) => ({
        slippageBps: s.slippageBps,
        customSlippage: s.customSlippage,
        deadlineMin: s.deadlineMin,
        expertMode: s.expertMode,
      }),
    },
  ),
);
