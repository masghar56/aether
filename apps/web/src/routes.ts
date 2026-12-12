import type { IconName } from "@/components/ui/Icon";

export interface RouteDef {
  readonly path: `/${string}`;
  readonly label: string;
  readonly icon: IconName;
  /**
   * Roadmap phase that builds it ("7", "9b"…); "deferred" when it isn't scheduled (it needs a
   * contract that doesn't exist yet); null once it's built.
   */
  readonly phase: string | null;
  /** What the page will do, shown on its placeholder. */
  readonly summary: string;
}

/** Every top-level page, in tab order. /swap is the default route. */
export const ROUTES: readonly RouteDef[] = [
  {
    path: "/swap",
    label: "Swap",
    icon: "swap",
    phase: null, // built in phase 7
    summary: "Quotes, slippage, approvals and swap execution with transaction tracking.",
  },
  {
    path: "/limit",
    label: "Limit",
    icon: "limit",
    phase: "deferred",
    summary:
      "Limit orders need an on-chain order book (a LimitOrderBook contract), which hasn't been built. They're deferred until it is.",
  },
  {
    path: "/liquidity",
    label: "Liquidity",
    icon: "liquidity",
    phase: null, // built in phase 8
    summary: "Add and remove liquidity, with LP share and pool-ratio previews.",
  },
  {
    path: "/pools",
    label: "Pools",
    icon: "pools",
    phase: null, // built in phase 8
    summary: "Every pool on this chain with reserves, and a detail page per pool.",
  },
  {
    path: "/farms",
    label: "Farms",
    icon: "farms",
    phase: null, // built in phase 9
    summary: "Stake LP tokens in MasterFarm and harvest AETH rewards.",
  },
  {
    path: "/portfolio",
    label: "Portfolio",
    icon: "portfolio",
    phase: null, // built in phase 10
    summary: "Your token balances and LP positions across the pools.",
  },
  {
    path: "/faucet",
    label: "Faucet",
    icon: "faucet",
    phase: null, // built in phase 9b
    summary: "Claim test tokens from the TestToken faucets (1,000 per token every 12 hours).",
  },
  {
    path: "/analytics",
    label: "Analytics",
    icon: "analytics",
    phase: null, // built in phase 10
    summary: "Price charts and pool activity from on-chain swap events.",
  },
];

export const DEFAULT_ROUTE = "/swap";

export function getRoute(path: string): RouteDef {
  const r = ROUTES.find((x) => x.path === path);
  if (!r) throw new Error(`Unknown route ${path}`);
  return r;
}
