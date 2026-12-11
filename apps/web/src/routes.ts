import type { IconName } from "@/components/ui/Icon";

export interface RouteDef {
  readonly path: `/${string}`;
  readonly label: string;
  readonly icon: IconName;
  /** Roadmap phase that builds it; null when it isn't scheduled yet (see CLAUDE.md). */
  readonly phase: number | null;
  /** What the page will do, shown on its placeholder. */
  readonly summary: string;
}

/** Every top-level page, in tab order. /swap is the default route. */
export const ROUTES: readonly RouteDef[] = [
  {
    path: "/swap",
    label: "Swap",
    icon: "swap",
    phase: 7,
    summary: "Quotes, slippage, approvals and swap execution with transaction tracking.",
  },
  {
    path: "/limit",
    label: "Limit",
    icon: "limit",
    phase: 9,
    summary: "Limit orders: set a target price and let the order fill when the pool reaches it.",
  },
  {
    path: "/liquidity",
    label: "Liquidity",
    icon: "liquidity",
    phase: 8,
    summary: "Add and remove liquidity, with LP share and pool-ratio previews.",
  },
  {
    path: "/pools",
    label: "Pools",
    icon: "pools",
    phase: 8,
    summary: "Every pool on this chain with reserves, and a detail page per pool.",
  },
  {
    path: "/farms",
    label: "Farms",
    icon: "farms",
    phase: 9,
    summary: "Stake LP tokens in MasterFarm and harvest AETH rewards.",
  },
  {
    path: "/portfolio",
    label: "Portfolio",
    icon: "portfolio",
    phase: 10,
    summary: "Your token balances and LP positions across the pools.",
  },
  {
    path: "/faucet",
    label: "Faucet",
    icon: "faucet",
    phase: null,
    summary: "Claim test tokens from the TestToken faucets (1,000 per token every 12 hours).",
  },
  {
    path: "/bridge",
    label: "Bridge",
    icon: "bridge",
    phase: null,
    summary: "Moving test tokens between the supported testnets.",
  },
  {
    path: "/analytics",
    label: "Analytics",
    icon: "analytics",
    phase: 10,
    summary: "Price charts and pool activity from on-chain swap events.",
  },
];

export const DEFAULT_ROUTE = "/swap";

export function getRoute(path: string): RouteDef {
  const r = ROUTES.find((x) => x.path === path);
  if (!r) throw new Error(`Unknown route ${path}`);
  return r;
}
