import { KEEPER_ADDRESSES } from "@aether/contracts/config/market";
import { Tooltip } from "@/components/ui/Tooltip";
import { useChainDeployment } from "@/hooks/useChainDeployment";
import { useLastRebalanced, useMarketPrices } from "@/hooks/useMarketPrices";
import { cn } from "@/lib/cn";
import { formatPercent, formatTimeAgo } from "@/lib/format";
import { compareRoute, formatPrice, SOURCE_LABEL, SOURCE_NOTE } from "@/lib/market/market";
import type { SwapQuote } from "@/lib/swap/quote";

type OkQuote = Extract<SwapQuote, { status: "ok" }>;

/**
 * Market rate vs the route's pool (spot) rate and when the keeper last rebalanced each pool on
 * the route: extra rows of the swap details. Nothing when either end has no market price.
 */
export function MarketPriceRows({ quote }: { quote: OkQuote }) {
  const dep = useChainDeployment();
  const market = useMarketPrices();
  const { byPair, ready } = useLastRebalanced();
  if (!dep.isSupported || !market.data) return null;
  const tokens = new Map(dep.tokens.map((t) => [t.address.toLowerCase(), t]));
  const decimalsOf = (a: string) => tokens.get(a.toLowerCase())?.decimals ?? 18;
  const cmp = compareRoute(quote.hops, decimalsOf, market.data);
  if (!cmp) return null;
  const symIn = tokens.get(quote.path[0]?.toLowerCase() ?? "")?.symbol ?? "?";
  const symOut = tokens.get(quote.path[quote.path.length - 1]?.toLowerCase() ?? "")?.symbol ?? "?";
  const keeper = KEEPER_ADDRESSES[dep.chainId];
  const label = (pair: string) =>
    dep.deployment.pairs.find((p) => p.address.toLowerCase() === pair.toLowerCase())?.label ??
    "pool";

  return (
    <>
      <div className="flex items-start justify-between gap-4 py-1.5">
        <dt className="text-ink-muted">
          Market price{" "}
          <Tooltip content={SOURCE_NOTE[cmp.source]}>
            <span className="text-ink-subtle underline decoration-dotted">
              ({SOURCE_LABEL[cmp.source]})
            </span>
          </Tooltip>
        </dt>
        <dd className="flex flex-col items-end text-right">
          <span className="num">
            1 {symIn} = {formatPrice(cmp.marketPrice)} {symOut}
          </span>
          <span
            className={cn(
              "num text-xs",
              Math.abs(cmp.deviationPct) > 0.5 ? "text-warning" : "text-ink-subtle",
            )}
          >
            pool {formatPrice(cmp.poolPrice)} ({formatPercent(cmp.deviationPct, { signed: true })})
          </span>
        </dd>
      </div>
      {keeper && (
        <div className="flex items-start justify-between gap-4 py-1.5">
          <dt className="text-ink-muted">Last rebalanced</dt>
          <dd className="num text-right">
            {quote.hops.map((h) => {
              const t = byPair.get(h.pair.toLowerCase());
              return (
                <span key={h.pair} className="block">
                  {quote.hops.length > 1 && `${label(h.pair)} `}
                  {t !== undefined ? (
                    formatTimeAgo(t * 1000)
                  ) : (
                    <span className="text-ink-subtle">
                      {ready ? "not in scanned history" : "…"}
                    </span>
                  )}
                </span>
              );
            })}
          </dd>
        </div>
      )}
    </>
  );
}
