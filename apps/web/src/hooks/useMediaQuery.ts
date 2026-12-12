import { useSyncExternalStore } from "react";

/** Live `matchMedia(query).matches` (false where matchMedia is missing). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function")
        return () => undefined;
      const m = window.matchMedia(query);
      m.addEventListener?.("change", onChange);
      return () => m.removeEventListener?.("change", onChange);
    },
    () =>
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia(query).matches
        : false,
    () => false,
  );
}

/** Below Tailwind's `sm` breakpoint (640px): phone layouts. */
export const PHONE_QUERY = "(max-width: 639.98px)";
