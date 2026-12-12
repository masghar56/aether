import { vi } from "vitest";

/**
 * Deterministic requestAnimationFrame for tests: frames run only when `step` is called, and
 * `pending()` says how many callbacks are still scheduled (a leak if > 0 after unmount).
 */
export function installFakeRaf() {
  let next = 1;
  let now = 0;
  const queue = new Map<number, FrameRequestCallback>();
  const raf = vi.fn((cb: FrameRequestCallback) => {
    const id = next++;
    queue.set(id, cb);
    return id;
  });
  const caf = vi.fn((id: number) => {
    queue.delete(id);
  });
  vi.stubGlobal("requestAnimationFrame", raf);
  vi.stubGlobal("cancelAnimationFrame", caf);
  return {
    pending: () => queue.size,
    /** Runs every queued frame once, `ms` after the previous step. */
    step(ms = 16) {
      now += ms;
      const due = [...queue.entries()];
      queue.clear();
      for (const [, cb] of due) cb(now);
    },
    restore: () => vi.unstubAllGlobals(),
  };
}

/** matchMedia that reports prefers-reduced-motion as `reduce`. */
export function stubReducedMotion(reduce: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: reduce && query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}
