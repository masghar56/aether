import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useBlockNumber } from "wagmi";
import { Icon } from "@/components/ui/Icon";
import { Panel } from "@/components/ui/Panel";
import { Skeleton } from "@/components/ui/Skeleton";
import { TimeSeriesChart } from "@/components/ui/TimeSeriesChart";
import { useChainDeployment } from "@/hooks/useChainDeployment";
import { usePoolActivity, usePoolsSnapshot } from "@/hooks/usePools";
import { aggregateActivity, type PairMeta } from "@/lib/pools/volume";
import {
  describeSeries,
  poolTvlUsd,
  protocolStats,
  recentSwapRows,
  topBy,
  tvlSeries,
  volumeSeries,
  type FeedPair,
} from "@/lib/analytics/analytics";
import { chainLabel, explorerAddressUrl, explorerTxUrl } from "@/lib/chainMeta";
import {
  formatCompact,
  formatTimeAgo,
  formatTokenAmount,
  formatUsd,
  truncateAddress,
} from "@/lib/format";
import { derivePrices } from "@/lib/portfolio/valuation";

/** Re-scan new blocks at most this often (the scan is incremental: one getLogs from the cache). */
const FEED_REFRESH_MS = 10_000;
const FEED_ROWS = 15;

const usdFmt = (v: number) => formatUsd(v, { compact: true });

export function AnalyticsView() {
  const dep = useChainDeployment();
  const snapshot = usePoolsSnapshot();
  const activity = usePoolActivity();
  const queryClient = useQueryClient();
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  // New blocks → refresh the scan (throttled) so the feed stays live.
  const { data: block } = useBlockNumber({ chainId: dep.chainId, watch: dep.isSupported });
  const last = useRef(0);
  useEffect(() => {
    if (block === undefined || Date.now() - last.current < FEED_REFRESH_MS) return;
    last.current = Date.now();
    void queryClient.invalidateQueries({ queryKey: ["aether", "poolLogs", dep.chainId] });
    setNow(Math.floor(Date.now() / 1000));
  }, [block, dep.chainId, queryClient]);

  const computed = useMemo(() => {
    if (!dep.isSupported || !snapshot.data) return undefined;
    const d = dep.deployment;
    const tok = new Map(d.tokens.map((t) => [t.address.toLowerCase(), t]));
    const decimals = new Map(d.tokens.map((t) => [t.address.toLowerCase(), t.decimals]));
    const prices = derivePrices({
      pools: snapshot.data.rows,
      decimals,
      usdc: d.tokens.find((t) => t.symbol === "USDC")?.address,
    });
    const pairs: FeedPair[] = snapshot.data.rows.map((r) => ({
      address: r.address,
      token0: r.token0,
      token1: r.token1,
      decimals0: decimals.get(r.token0.toLowerCase()) ?? 18,
      decimals1: decimals.get(r.token1.toLowerCase()) ?? 18,
      label: r.label,
      symbol0: tok.get(r.token0.toLowerCase())?.symbol ?? "?",
      symbol1: tok.get(r.token1.toLowerCase())?.symbol ?? "?",
    }));
    const pools = snapshot.data.rows.map((r, i) => ({
      label: r.label,
      address: r.address,
      tvl: poolTvlUsd(r, pairs[i] as PairMeta, prices),
    }));
    const tvlNow = pools.every((p) => p.tvl === undefined)
      ? undefined
      : pools.reduce((s, p) => s + (p.tvl ?? 0), 0);
    return { prices, pairs, pools, tvlNow };
  }, [dep, snapshot.data]);

  const history = useMemo(() => {
    const a = activity.data;
    if (!computed || !a) return undefined;
    const scanNow = Math.max(now, Math.floor(activity.dataUpdatedAt / 1000));
    const stats = protocolStats({
      swaps: a.swaps,
      pairs: computed.pairs,
      prices: computed.prices,
      now: scanNow,
      historyStart: a.historyStart,
      tvlUsd: computed.tvlNow,
    });
    const span = Math.max(1, scanNow - a.historyStart);
    const vol = volumeSeries({
      swaps: a.swaps,
      pairs: computed.pairs,
      prices: computed.prices,
      historyStart: a.historyStart,
      now: scanNow,
    });
    const tvl = tvlSeries({
      syncs: a.syncs,
      pairs: computed.pairs,
      prices: computed.prices,
      bucketSec: vol.bucketSec,
    });
    const per = aggregateActivity(
      a.swaps,
      computed.pairs,
      computed.prices,
      scanNow,
      a.historyStart,
    );
    return {
      stats,
      span,
      bucketSec: vol.bucketSec,
      vol: vol.points,
      volCaption: describeSeries(
        vol.points.filter((p) => p.value > 0),
        span,
        vol.bucketSec,
      ),
      tvl,
      tvlCaption: describeSeries(tvl, span, vol.bucketSec),
      volumeByPool: computed.pools.map((p) => ({
        ...p,
        volume: per.get(p.address.toLowerCase())?.volume24hUsd,
      })),
      feed: recentSwapRows(a.swaps, computed.pairs, FEED_ROWS),
    };
  }, [computed, activity.data, activity.dataUpdatedAt, now]);

  if (!dep.isSupported) return null;
  const cov = history?.stats.coverage;
  const window = cov ? (cov.full ? "24h" : cov.label) : undefined;

  const stat = (label: string, value: string | undefined, note: string | undefined) => (
    <div className="rounded-2xl border border-line bg-panel px-4 py-3">
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="num mt-1 text-2xl">{value ?? <Skeleton className="h-7 w-20" />}</dd>
      {note && <p className="mt-1 text-xs text-ink-subtle">{note}</p>}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-ink-muted" role="status">
        {chainLabel(dep.chainId)}. Values use pool-derived prices (USDC = $1).{" "}
        {activity.isLoading && activity.progress ? (
          <span>
            Reading swap history: block{" "}
            <span className="num">{activity.progress.scannedTo.toLocaleString("en-US")}</span> of{" "}
            <span className="num">{activity.progress.toBlock.toLocaleString("en-US")}</span> (
            {Math.floor(
              (100 * Math.max(0, activity.progress.scannedTo - activity.progress.fromBlock)) /
                Math.max(1, activity.progress.toBlock - activity.progress.fromBlock),
            )}
            %). Later visits only read new blocks.
          </span>
        ) : activity.isError ? (
          <span className="text-negative">
            Couldn't read swap history.{" "}
            <button type="button" className="underline" onClick={() => void activity.refetch()}>
              Retry
            </button>
          </span>
        ) : null}
      </p>

      <dl className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5" aria-label="Protocol stats">
        {stat(
          "TVL",
          computed?.tvlNow !== undefined ? usdFmt(computed.tvlNow) : undefined,
          "now, from current reserves",
        )}
        {stat(
          "Volume",
          history ? usdFmt(history.stats.volume24hUsd) : undefined,
          window && `${window}${cov && !cov.full ? " (deployment is newer than a day)" : ""}`,
        )}
        {stat("Fees (0.30%)", history ? usdFmt(history.stats.fees24hUsd) : undefined, window)}
        {stat(
          "Trades",
          history ? formatCompact(history.stats.trades24h) : undefined,
          window && `${window}, multi-hop counted once`,
        )}
        {stat(
          "Unique traders",
          history
            ? history.stats.traders24h === undefined
              ? "unknown"
              : `${formatCompact(history.stats.traders24h)}${history.stats.tradersPartial ? "+" : ""}`
            : undefined,
          window && `${window}, by transaction sender`,
        )}
      </dl>

      <div className="grid gap-4 lg:grid-cols-2">
        {(
          [
            ["TVL over time", "line", history?.tvl, history?.tvlCaption, "TVL over time"],
            [
              "Volume over time",
              "histogram",
              history?.vol,
              history?.volCaption,
              "Volume per bucket",
            ],
          ] as const
        ).map(([title, kind, points, caption, aria]) => (
          <Panel key={title} className="flex flex-col gap-2">
            <h2 className="font-display text-base font-semibold tracking-wide">{title}</h2>
            {points && caption ? (
              <>
                <TimeSeriesChart
                  points={points}
                  kind={kind}
                  label={`${aria}: ${caption.caption}`}
                  sparse={caption.sparse}
                  showSeconds={(history?.bucketSec ?? 3600) < 300}
                  formatValue={usdFmt}
                />
                <p className="text-xs text-ink-subtle">
                  {caption.caption}.{" "}
                  {caption.sparse &&
                    "Short history: this is everything there is, nothing extrapolated or annualised."}
                  {kind === "line" &&
                    " Valued at today's pool prices, so it tracks liquidity, not price."}
                </p>
              </>
            ) : (
              <Skeleton className="h-56 w-full" />
            )}
          </Panel>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel className="flex flex-col gap-2">
          <h2 className="font-display text-base font-semibold tracking-wide">Top pools by TVL</h2>
          <ol className="flex flex-col gap-1 text-sm">
            {(computed ? topBy(computed.pools, (p) => p.tvl) : []).map((p) => (
              <li key={p.address} className="flex justify-between">
                <span>{p.label}</span>
                <span className="num">{p.tvl !== undefined ? usdFmt(p.tvl) : "unpriced"}</span>
              </li>
            ))}
          </ol>
        </Panel>
        <Panel className="flex flex-col gap-2">
          <h2 className="font-display text-base font-semibold tracking-wide">
            Top pools by volume{window ? ` (${window})` : ""}
          </h2>
          <ol className="flex flex-col gap-1 text-sm">
            {(history ? topBy(history.volumeByPool, (p) => p.volume) : []).map((p) => (
              <li key={p.address} className="flex justify-between">
                <span>{p.label}</span>
                <span className="num">{usdFmt(p.volume ?? 0)}</span>
              </li>
            ))}
          </ol>
        </Panel>
      </div>

      <Panel aria-label="Recent swaps" padded={false} className="overflow-hidden">
        <h2 className="p-4 font-display text-base font-semibold tracking-wide">Recent swaps</h2>
        {!history ? (
          <div className="p-4">
            <Skeleton className="h-24 w-full" />
          </div>
        ) : history.feed.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-ink-muted">No swaps on this chain yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm">
              <thead className="border-y border-line text-xs text-ink-muted">
                <tr>
                  <th scope="col" className="px-4 py-2 text-left font-medium">
                    Trader
                  </th>
                  <th scope="col" className="px-4 py-2 text-left font-medium">
                    Pool
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    In
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    Out
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    When
                  </th>
                </tr>
              </thead>
              <tbody>
                {history.feed.map((r) => {
                  const txHref = r.tx ? explorerTxUrl(dep.chainId, r.tx) : undefined;
                  const who = r.trader ? explorerAddressUrl(dep.chainId, r.trader) : undefined;
                  return (
                    <tr key={r.id} className="border-b border-line/60">
                      <td className="num px-4 py-2">
                        {r.trader ? (
                          who ? (
                            <a
                              href={who}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="text-primary"
                            >
                              {truncateAddress(r.trader)}
                            </a>
                          ) : (
                            truncateAddress(r.trader)
                          )
                        ) : (
                          <span className="text-ink-subtle">unknown</span>
                        )}
                      </td>
                      <td className="px-4 py-2">{r.pairLabel}</td>
                      <td className="num px-4 py-2 text-right">
                        {formatTokenAmount(r.amountIn, r.decimalsIn)} {r.symbolIn}
                      </td>
                      <td className="num px-4 py-2 text-right">
                        {formatTokenAmount(r.amountOut, r.decimalsOut)} {r.symbolOut}
                      </td>
                      <td className="px-4 py-2 text-right text-ink-muted">
                        {txHref ? (
                          <a
                            href={txHref}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="inline-flex items-center gap-1 hover:text-ink"
                          >
                            {formatTimeAgo(r.time * 1000)} <Icon name="external" size={12} />
                          </a>
                        ) : (
                          formatTimeAgo(r.time * 1000)
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
