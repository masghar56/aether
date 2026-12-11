import { createBrowserRouter, Navigate, type RouteObject } from "react-router";
import { AppLayout } from "@/components/layout/AppLayout";
import { RootErrorPage } from "@/components/RootErrorPage";
import AnalyticsPage from "@/pages/AnalyticsPage";
import FarmsPage from "@/pages/FarmsPage";
import FaucetPage from "@/pages/FaucetPage";
import LimitPage from "@/pages/LimitPage";
import AddLiquidityPage from "@/pages/AddLiquidityPage";
import LiquidityPage from "@/pages/LiquidityPage";
import RemoveLiquidityPage from "@/pages/RemoveLiquidityPage";
import WrapPage from "@/pages/WrapPage";
import NotFoundPage from "@/pages/NotFoundPage";
import PoolsPage from "@/pages/PoolsPage";
import PortfolioPage from "@/pages/PortfolioPage";
import SwapPage from "@/pages/SwapPage";
import { DEFAULT_ROUTE } from "@/routes";

export const routeObjects: RouteObject[] = [
  {
    path: "/",
    element: <AppLayout />,
    errorElement: <RootErrorPage />,
    children: [
      { index: true, element: <Navigate to={DEFAULT_ROUTE} replace /> },
      { path: "swap", element: <SwapPage /> },
      { path: "limit", element: <LimitPage /> },
      { path: "liquidity", element: <LiquidityPage /> },
      { path: "liquidity/add", element: <AddLiquidityPage /> },
      { path: "liquidity/remove", element: <RemoveLiquidityPage /> },
      // Wrap/unwrap has no tab: the swap page links here for ETH ↔ WETH.
      { path: "wrap", element: <WrapPage /> },
      { path: "pools", element: <PoolsPage /> },
      { path: "farms", element: <FarmsPage /> },
      { path: "portfolio", element: <PortfolioPage /> },
      { path: "faucet", element: <FaucetPage /> },
      { path: "analytics", element: <AnalyticsPage /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
];

export function createAppRouter() {
  return createBrowserRouter(routeObjects);
}
