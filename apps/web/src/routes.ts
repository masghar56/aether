import type { IconName } from "@/components/ui/Icon";

export interface RouteDef {
  readonly path: `/${string}`;
  readonly label: string;
  readonly icon: IconName;
}

/** Every top-level page, in tab order. /swap is the default route. */
export const ROUTES: readonly RouteDef[] = [
  {
    path: "/swap",
    label: "Swap",
    icon: "swap",
  },
  {
    path: "/liquidity",
    label: "Liquidity",
    icon: "liquidity",
  },
  {
    path: "/pools",
    label: "Pools",
    icon: "pools",
  },
  {
    path: "/farms",
    label: "Farms",
    icon: "farms",
  },
  {
    path: "/portfolio",
    label: "Portfolio",
    icon: "portfolio",
  },
  {
    path: "/faucet",
    label: "Faucet",
    icon: "faucet",
  },
  {
    path: "/analytics",
    label: "Analytics",
    icon: "analytics",
  },
];

export const DEFAULT_ROUTE = "/swap";
