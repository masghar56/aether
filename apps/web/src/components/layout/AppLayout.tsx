import { Outlet, useLocation } from "react-router";
import { ChainBanner } from "@/components/chain/ChainBanner";
import { RouteErrorBoundary } from "@/components/RouteErrorBoundary";
import { useWalletEvents } from "@/hooks/useWalletEvents";
import { BottomNav, TabDeck } from "./NavTabs";
import { TopRail } from "./TopRail";

export function AppLayout() {
  useWalletEvents();
  const { pathname } = useLocation();
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="ambient-opaque sticky top-0 z-40 border-b border-line bg-bg/70 backdrop-blur-xl">
        <TopRail />
        <TabDeck />
        <ChainBanner />
      </header>
      {/* Bottom padding keeps content clear of the fixed phone nav. */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-8 pb-28 sm:px-6 sm:pb-12">
        {/* One boundary per route: keyed by path so navigating away resets it. */}
        <RouteErrorBoundary key={pathname}>
          {/* Remounted per route: fades in, its panels rise in a short stagger (index.css). */}
          <div className="route-enter">
            <Outlet />
          </div>
        </RouteErrorBoundary>
      </main>
      <BottomNav />
    </div>
  );
}
