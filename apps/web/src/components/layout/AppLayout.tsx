import { Suspense, useEffect } from "react";
import { Outlet, useLocation } from "react-router";
import { ChainBanner } from "@/components/chain/ChainBanner";
import { RpcBanner } from "@/components/chain/RpcBanner";
import { RouteErrorBoundary } from "@/components/RouteErrorBoundary";
import { useWalletEvents } from "@/hooks/useWalletEvents";
import { BottomNav, TabDeck } from "./NavTabs";
import { preloadAllPagesWhenIdle } from "@/pages/lazyPages";
import { PageSkeleton } from "./PageSkeleton";
import { TopRail } from "./TopRail";

/**
 * Rendered inside the page's Suspense boundary, so its effect runs only once the current page's
 * chunk has arrived: then the other pages are fetched in idle time, not competing with it.
 */
function AfterPageReady() {
  useEffect(() => preloadAllPagesWhenIdle(), []);
  return null;
}

export function AppLayout() {
  useWalletEvents();
  const { pathname } = useLocation();
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="ambient-opaque sticky top-0 z-40 border-b border-line bg-bg/70 backdrop-blur-xl">
        <TopRail />
        <TabDeck />
        <ChainBanner />
        <RpcBanner />
      </header>
      {/* Bottom padding keeps content clear of the fixed phone nav. */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-8 pb-28 sm:px-6 sm:pb-12">
        {/* One boundary per route: keyed by path so navigating away resets it. */}
        <RouteErrorBoundary key={pathname}>
          {/* Remounted per route: fades in, its panels rise in a short stagger (index.css). */}
          <div className="route-enter">
            <Suspense fallback={<PageSkeleton />}>
              <Outlet />
              <AfterPageReady />
            </Suspense>
          </div>
        </RouteErrorBoundary>
      </main>
      <BottomNav />
    </div>
  );
}
