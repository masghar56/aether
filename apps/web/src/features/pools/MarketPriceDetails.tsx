import { KEEPER_ADDRESSES } from "@aether/contracts/config/market";
import { Tooltip } from "@/components/ui/Tooltip";
import { useChainDeployment } from "@/hooks/useChainDeployment";
import { useLastRebalanced, useMarketPrices } from "@/hooks/useMarketPrices";
import { usePoolsSnapshot } from "@/hooks/usePools";
import { cn } from "@/lib/cn";
import { formatPercent, formatTimeAgo } from "@/lib/format";
import { comparePool, formatPrice, SOURCE_LABEL, SOURCE_NOTE } from "@/lib/market/market";

/**
 * Pool price vs market price, deviation and the keeper's last rebalance, as extra rows of the
 * pools table's details list (<dt>/<dd> pairs). No market number when a feed is missing/stale.
 */
export function MarketPriceDetails({ pair, label }: { pair: string; label: string }) {
  const dep = useChainDeployment();
  const snapshot = usePoolsSnapshot();
  const market = useMarketPrices();
  const { byPair, ready } = useLastRebalanced();
  if (!dep.isSupported || !snapshot.data) return null;
  const row = snapshot.data.rows.find((r) => r.address.toLowerCase() === pair.toLowerCase());
  const [baseSym = "", quoteSym = ""] = label.split("/");
  const base = dep.tokenBySymbol[baseSym];
  if (!row || !base) return null;
  const decimals = new Map(dep.tokens.map((t) => [t.address.toLowerCase(), t.decimals]));
  const decimalsOf = (a: string) => decimals.get(a.toLowerCase()) ?? 18;
  const baseIs0 = row.token0.toLowerCase() === base.address.toLowerCase();
  const r0 = Number(row.reserve0) / 10 ** decimalsOf(row.token0);
  const r1 = Number(row.reserve1) / 10 ** decimalsOf(row.token1);
  const poolPrice = r0 > 0 && r1 > 0 ? (baseIs0 ? r1 / r0 : r0 / r1) : undefined;
  const cmp = market.data ? comparePool(row, base.address, decimalsOf, market.data) : undefined;
  const keeper = KEEPER_ADDRESSES[dep.chainId];
  const last = byPair.get(pair.toLowerCase());

  return (
    <>
      <dt className="text-ink-muted">Pool price</dt>
      <dd className="num">
        {poolPrice === undefined ? "—" : `1 ${baseSym} = ${formatPrice(poolPrice)} ${quoteSym}`}
      </dd>
      {cmp && (
        <>
          <dt className="text-ink-muted">
            Market price{" "}
            <Tooltip content={SOURCE_NOTE[cmp.source]}>
              <span className="text-ink-subtle underline decoration-dotted">
                ({SOURCE_LABEL[cmp.source]})
              </span>
            </Tooltip>
          </dt>
          <dd className="num">
            1 {baseSym} = {formatPrice(cmp.marketPrice)} {quoteSym}
          </dd>
          <dt className="text-ink-muted">Pool vs market</dt>
          <dd className={cn("num", Math.abs(cmp.deviationPct) > 0.5 && "text-warning")}>
            {formatPercent(cmp.deviationPct, { signed: true })}
          </dd>
        </>
      )}
      {keeper && (
        <>
          <dt className="text-ink-muted">Last rebalanced</dt>
          <dd className="num">
            {last !== undefined ? (
              formatTimeAgo(last * 1000)
            ) : ready ? (
              <span className="text-ink-subtle">not in the scanned history</span>
            ) : (
              <span className="text-ink-subtle">…</span>
            )}
          </dd>
        </>
      )}
    </>
  );
}
