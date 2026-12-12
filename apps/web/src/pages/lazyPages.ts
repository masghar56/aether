import { lazy, type ComponentType } from "react";

/**
 * Route-level code splitting: every page is its own chunk, so the first load carries only the
 * shell. `preloadPage` starts a page's download early (current URL at startup, nav links on
 * hover/focus/touch, everything else when the browser is idle), so the skeleton fallback is
 * rarely seen and never an empty frame.
 */
const loaders = {
  "/swap": () => import("./SwapPage"),
  "/liquidity": () => import("./LiquidityPage"),
  "/liquidity/add": () => import("./AddLiquidityPage"),
  "/liquidity/remove": () => import("./RemoveLiquidityPage"),
  "/wrap": () => import("./WrapPage"),
  "/pools": () => import("./PoolsPage"),
  "/farms": () => import("./FarmsPage"),
  "/portfolio": () => import("./PortfolioPage"),
  "/faucet": () => import("./FaucetPage"),
  "/analytics": () => import("./AnalyticsPage"),
} satisfies Record<string, () => Promise<{ default: ComponentType }>>;

export type PagePath = keyof typeof loaders;

const started = new Map<string, Promise<unknown>>();

/** Starts (once) the download of the page at `path`; unknown paths are ignored. */
export function preloadPage(path: string): void {
  const load = (loaders as Record<string, (() => Promise<unknown>) | undefined>)[path];
  if (!load || started.has(path)) return;
  // A failed preload is retried by the real navigation (React.lazy calls the loader again).
  started.set(
    path,
    load().catch(() => started.delete(path)),
  );
}

let idleScheduled = false;

/** After the first page is up: fetch the rest while the browser is idle (once per session). */
export function preloadAllPagesWhenIdle(): void {
  if (idleScheduled || typeof window === "undefined") return;
  idleScheduled = true;
  const run = () => Object.keys(loaders).forEach(preloadPage);
  // A short head start for the page's own data reads, then idle time.
  setTimeout(() => {
    if ("requestIdleCallback" in window) window.requestIdleCallback(run, { timeout: 4000 });
    else run();
  }, 1500);
}

export const SwapPage = lazy(loaders["/swap"]);
export const LiquidityPage = lazy(loaders["/liquidity"]);
export const AddLiquidityPage = lazy(loaders["/liquidity/add"]);
export const RemoveLiquidityPage = lazy(loaders["/liquidity/remove"]);
export const WrapPage = lazy(loaders["/wrap"]);
export const PoolsPage = lazy(loaders["/pools"]);
export const FarmsPage = lazy(loaders["/farms"]);
export const PortfolioPage = lazy(loaders["/portfolio"]);
export const FaucetPage = lazy(loaders["/faucet"]);
export const AnalyticsPage = lazy(loaders["/analytics"]);
