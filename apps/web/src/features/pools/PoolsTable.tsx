import { Fragment, useMemo, useState } from "react";
import { Link } from "react-router";
import { formatUnits } from "viem";
import { CHAINS } from "@aether/contracts/config/chains";
import { Icon } from "@/components/ui/Icon";
import { Input } from "@/components/ui/Input";
import { Panel } from "@/components/ui/Panel";
import { Skeleton } from "@/components/ui/Skeleton";
import { Sparkline } from "@/components/ui/Sparkline";
import { TokenIcon } from "@/components/ui/TokenIcon";
import { Tooltip } from "@/components/ui/Tooltip";
import { useChainDeployment } from "@/hooks/useChainDeployment";
import { usePoolActivity, usePoolsSnapshot } from "@/hooks/usePools";
import { useMediaQuery, PHONE_QUERY } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/cn";
import { formatApr, formatPercent, formatTokenAmount, formatUsd } from "@/lib/format";
import { farmAprPct, feeAprPct, fundedDays } from "@/lib/pools/apr";
import {
  aggregateActivity,
  coverageLabel,
  sparklineSeries,
  type PairMeta,
} from "@/lib/pools/volume";
import { poolImpliedUsdPrices } from "@/lib/swap/prices";
import { MarketPriceDetails } from "./MarketPriceDetails";

type SortKey = "label" | "tvl" | "volume" | "fees" | "apr";

interface Row {
  address: string;
  label: string;
  pid: number;
  sym0: string;
  sym1: string;
  reserve0: string;
  reserve1: string;
  tvl: number | undefined;
  volume: number | undefined;
  fees: number | undefined;
  swaps: number;
  unpriced: boolean;
  farmApr: number | undefined;
  feeApr: number | undefined;
  stakedPct: number;
  spark: number[];
}

export function PoolsTable() {
  const dep = useChainDeployment();
  const snapshot = usePoolsSnapshot();
  const activity = usePoolActivity();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "tvl", dir: -1 });
  const [open, setOpen] = useState<string | undefined>();

  const computed = useMemo(() => {
    if (!dep.isSupported || !snapshot.data) return undefined;
    const d = dep.deployment;
    const tok = new Map(d.tokens.map((t) => [t.address.toLowerCase(), t]));
    const usdc = dep.tokenBySymbol.USDC;
    const decimals = new Map(d.tokens.map((t) => [t.address.toLowerCase(), t.decimals]));
    const prices = usdc
      ? poolImpliedUsdPrices(
          snapshot.data.rows.map((r) => ({
            token0: r.token0,
            token1: r.token1,
            reserve0: r.reserve0,
            reserve1: r.reserve1,
          })),
          decimals,
          usdc.address,
        )
      : new Map<string, number>();
    const metas: PairMeta[] = snapshot.data.rows.map((r) => ({
      address: r.address,
      token0: r.token0,
      token1: r.token1,
      decimals0: decimals.get(r.token0.toLowerCase()) ?? 18,
      decimals1: decimals.get(r.token1.toLowerCase()) ?? 18,
    }));
    // "Now" = when the log scan finished: the 24h window is measured against the data's own time.
    const now = Math.floor(activity.dataUpdatedAt / 1000);
    const agg = activity.data
      ? aggregateActivity(activity.data.swaps, metas, prices, now, activity.data.historyStart)
      : undefined;
    const coverage = activity.data
      ? Math.max(0, now - Math.max(now - 86_400, activity.data.historyStart))
      : undefined;
    const reward = d.tokens.find((t) => t.role === "reward");
    const rewardPrice = reward ? prices.get(reward.address.toLowerCase()) : undefined;
    const blockTimeMs = d.params.rewardBlockTimeMs;

    const rows: Row[] = snapshot.data.rows.map((r, i) => {
      const t0 = tok.get(r.token0.toLowerCase());
      const t1 = tok.get(r.token1.toLowerCase());
      const meta = metas[i] as PairMeta;
      const p0 = prices.get(r.token0.toLowerCase());
      const p1 = prices.get(r.token1.toLowerCase());
      const tvl =
        p0 !== undefined && p1 !== undefined
          ? Number(formatUnits(r.reserve0, meta.decimals0)) * p0 +
            Number(formatUnits(r.reserve1, meta.decimals1)) * p1
          : undefined;
      const stakedTvl =
        tvl !== undefined && r.totalSupply > 0n
          ? (tvl * Number(r.totalStaked)) / Number(r.totalSupply)
          : 0;
      const a = agg?.get(r.address.toLowerCase());
      return {
        address: r.address,
        label: r.label,
        pid: r.pid,
        sym0: t0?.symbol ?? "?",
        sym1: t1?.symbol ?? "?",
        reserve0: formatTokenAmount(r.reserve0, meta.decimals0),
        reserve1: formatTokenAmount(r.reserve1, meta.decimals1),
        tvl,
        volume: a?.volume24hUsd,
        fees: a?.fees24hUsd,
        swaps: a?.swaps24h ?? 0,
        unpriced: a?.unpriced ?? false,
        farmApr:
          blockTimeMs !== undefined
            ? farmAprPct({
                rewardPerBlock: snapshot.data.rewardPerBlock,
                rewardDecimals: reward?.decimals ?? 18,
                allocPoint: r.allocPoint,
                totalAllocPoint: snapshot.data.totalAllocPoint,
                blockTimeMs,
                rewardPriceUsd: rewardPrice,
                stakedTvlUsd: stakedTvl,
              })
            : undefined,
        feeApr:
          a && tvl !== undefined
            ? feeAprPct({ fees24hUsd: a.fees24hUsd, tvlUsd: tvl, coverageSec: a.coverageSec })
            : undefined,
        stakedPct: r.totalSupply > 0n ? Number((r.totalStaked * 10_000n) / r.totalSupply) / 100 : 0,
        spark: activity.data ? sparklineSeries(activity.data.syncs, meta) : [],
      };
    });
    const days =
      blockTimeMs !== undefined
        ? fundedDays({
            balance: snapshot.data.farmBalance,
            rewardPerBlock: snapshot.data.rewardPerBlock,
            blockTimeMs,
          })
        : undefined;
    return {
      rows,
      coverage,
      blockTimeMs,
      rewardPrice,
      days,
      rewardSymbol: reward?.symbol ?? "AETH",
    };
  }, [dep, snapshot.data, activity.data, activity.dataUpdatedAt]);

  const phone = useMediaQuery(PHONE_QUERY);
  if (!dep.isSupported) return null;

  const isArbitrum = dep.chainId === CHAINS.arbitrumSepolia.id;
  const cov = computed?.coverage !== undefined ? coverageLabel(computed.coverage) : undefined;
  const aprTooltip = computed
    ? [
        computed.blockTimeMs !== undefined
          ? `Assumes one block every ${computed.blockTimeMs / 1000} s.`
          : "This deployment file doesn't record its block-time assumption, so APR can't be computed.",
        isArbitrum
          ? "On Arbitrum, block.number follows L1 (~12 s), so this uses L1 blocks, not L2 ones."
          : "",
        computed.rewardPrice !== undefined
          ? `${computed.rewardSymbol} priced at ${formatUsd(computed.rewardPrice)} from the pools.`
          : `${computed.rewardSymbol} has no pool price.`,
        "Over the LP currently staked; it falls as more is staked.",
        computed.days !== undefined
          ? `The farm is pre-funded: about ${Math.floor(computed.days)} days of rewards left at this rate.`
          : "",
      ]
        .filter(Boolean)
        .join(" ")
    : "";

  const q = query.trim().toLowerCase();
  const rows = (computed?.rows ?? [])
    .filter(
      (r) =>
        !q ||
        r.label.toLowerCase().includes(q) ||
        r.sym0.toLowerCase().includes(q) ||
        r.sym1.toLowerCase().includes(q),
    )
    .sort((a, b) => {
      if (sort.key === "label") return a.label.localeCompare(b.label) * sort.dir;
      const val = (r: Row) =>
        sort.key === "tvl"
          ? r.tvl
          : sort.key === "volume"
            ? r.volume
            : sort.key === "fees"
              ? r.fees
              : r.farmApr;
      return ((val(a) ?? -1) - (val(b) ?? -1)) * sort.dir;
    });

  const sortButton = (key: SortKey, label: string) => (
    <button
      type="button"
      onClick={() =>
        setSort((s) => ({
          key,
          dir: s.key === key ? ((s.dir * -1) as 1 | -1) : key === "label" ? 1 : -1,
        }))
      }
      className="inline-flex items-center gap-1 hover:text-ink"
    >
      {label}
      {sort.key === key && (
        <Icon name="chevronDown" size={14} className={sort.dir === 1 ? "rotate-180" : undefined} />
      )}
    </button>
  );
  const ariaSort = (key: SortKey) =>
    sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none";
  const header = (key: SortKey, label: string, align = "text-right") => (
    <th scope="col" aria-sort={ariaSort(key)} className={cn("px-3 py-2 font-medium", align)}>
      {sortButton(key, label)}
    </th>
  );

  // Cell renderers shared by the desktop table and the phone cards.
  const volumeOf = (r: Row) =>
    activity.data ? (
      r.unpriced && !r.volume ? (
        "unpriced"
      ) : (
        formatUsd(r.volume ?? 0, { compact: true })
      )
    ) : (
      <Skeleton className="h-4 w-14" />
    );
  const feesOf = (r: Row) =>
    activity.data ? formatUsd(r.fees ?? 0, { compact: true }) : <Skeleton className="h-4 w-12" />;
  const aprOf = (r: Row) =>
    r.farmApr !== undefined ? (
      <span title="Approximate">≈ {formatApr(r.farmApr)}</span>
    ) : (
      <span
        className="text-ink-subtle"
        title={r.stakedPct === 0 ? "Nobody has staked this LP yet" : undefined}
      >
        {r.stakedPct === 0 ? "no stakers" : "—"}
      </span>
    );
  const sparkOf = (r: Row) =>
    activity.data ? (
      <Sparkline points={r.spark} label={`${r.label} price history`} />
    ) : (
      <Skeleton className="h-6 w-24" />
    );
  const detailsOf = (r: Row) => (
    <div className="flex flex-wrap items-start justify-between gap-6 text-sm">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1">
        <dt className="text-ink-muted">Reserve {r.sym0}</dt>
        <dd className="num">{r.reserve0}</dd>
        <dt className="text-ink-muted">Reserve {r.sym1}</dt>
        <dd className="num">{r.reserve1}</dd>
        <dt className="text-ink-muted">Swaps in window</dt>
        <dd className="num">{r.swaps}</dd>
        <dt className="text-ink-muted">LP staked in farm</dt>
        <dd className="num">{r.stakedPct}%</dd>
        <dt className="text-ink-muted">Fee APR</dt>
        <dd className="num">
          {r.feeApr !== undefined ? (
            `≈ ${formatPercent(r.feeApr)}`
          ) : (
            <span className="text-ink-subtle">needs 24h of history</span>
          )}
        </dd>
        <MarketPriceDetails pair={r.address} label={r.label} />
      </dl>
      <div className="flex flex-wrap gap-2">
        <Link
          to={`/liquidity/add?a=${r.sym0}&b=${r.sym1}`}
          className="rounded-lg bg-primary px-3 py-1.5 font-medium text-primary-ink"
        >
          Add
        </Link>
        <Link
          to={`/liquidity/remove?pair=${r.address}`}
          className="rounded-lg border border-line px-3 py-1.5 hover:border-line-strong"
        >
          Remove
        </Link>
        <Link
          to={`/farms?pid=${r.pid}`}
          className="rounded-lg border border-line px-3 py-1.5 text-ink-muted hover:border-line-strong"
        >
          Stake in Farms
        </Link>
      </div>
    </div>
  );

  return (
    <Panel padded={false} className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <Input
          aria-label="Search pools"
          placeholder="Search by token"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="w-full sm:w-64"
        />
        <div className="text-xs text-ink-muted" role="status">
          {activity.isLoading && activity.progress ? (
            <span>
              Reading swap history: block{" "}
              <span className="num">{activity.progress.scannedTo.toLocaleString("en-US")}</span> of{" "}
              <span className="num">{activity.progress.toBlock.toLocaleString("en-US")}</span> (
              {Math.floor(
                (100 * Math.max(0, activity.progress.scannedTo - activity.progress.fromBlock)) /
                  Math.max(1, activity.progress.toBlock - activity.progress.fromBlock),
              )}
              %)
            </span>
          ) : activity.isError ? (
            <span className="text-negative">
              Couldn't read swap history.{" "}
              <button type="button" className="underline" onClick={() => void activity.refetch()}>
                Retry
              </button>
            </span>
          ) : cov && !cov.full ? (
            <span>
              Volume and fees cover only the <strong className="text-warning">{cov.label}</strong>:
              this deployment is newer than a day. Nothing is extrapolated.
            </span>
          ) : cov ? (
            <span>Volume and fees: last 24h</span>
          ) : null}
        </div>
      </div>

      {snapshot.isLoading ? (
        <div className="flex flex-col gap-2 p-4">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : snapshot.isError ? (
        <p className="p-4 text-sm text-negative">
          Couldn't read the pools.{" "}
          <button type="button" className="underline" onClick={() => void snapshot.refetch()}>
            Retry
          </button>
        </p>
      ) : phone ? (
        // Phones: one card per pool (pair + TVL prominent, the rest as label/value pairs),
        // so nothing scrolls sideways at 390px.
        <>
          <div className="flex items-center justify-end gap-2 px-4 pb-3 text-xs text-ink-muted">
            <label htmlFor="pool-sort">Sort by</label>
            <select
              id="pool-sort"
              value={`${sort.key}:${sort.dir}`}
              onChange={(e) => {
                const [key, dir] = e.target.value.split(":");
                setSort({ key: key as SortKey, dir: dir === "1" ? 1 : -1 });
              }}
              className="rounded-lg border border-line bg-bg-raised px-2 py-1 text-ink"
            >
              <option value="tvl:-1">TVL</option>
              <option value="volume:-1">Volume</option>
              <option value="fees:-1">Fees</option>
              <option value="apr:-1">Farm APR</option>
              <option value="label:1">Name</option>
            </select>
          </div>
          {rows.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-ink-muted">
              No pools match "{query}".
            </p>
          ) : (
            <ul className="flex flex-col gap-3 px-4 pb-4" aria-label="Pools">
              {rows.map((r) => {
                const expanded = open === r.address;
                return (
                  <li
                    key={r.address}
                    className="lift rounded-2xl border border-line bg-panel p-4"
                    aria-label={`${r.label} pool`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <span className="flex items-center gap-2 font-display text-base font-semibold">
                        <TokenIcon symbol={r.sym0} size={22} />
                        <TokenIcon symbol={r.sym1} size={22} />
                        {r.label}
                      </span>
                      <span className="text-right">
                        <span className="block text-xs text-ink-muted">TVL</span>
                        <span className="num text-lg">
                          {r.tvl !== undefined ? formatUsd(r.tvl, { compact: true }) : "—"}
                        </span>
                      </span>
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                      <dt className="text-ink-muted">
                        {cov && !cov.full
                          ? `Volume (${cov.label.replace(" of data", "")})`
                          : "Volume 24h"}
                      </dt>
                      <dd className="num text-right">{volumeOf(r)}</dd>
                      <dt className="text-ink-muted">Fees</dt>
                      <dd className="num text-right">{feesOf(r)}</dd>
                      <dt className="text-ink-muted">Farm APR</dt>
                      <dd className="num text-right">{aprOf(r)}</dd>
                      <dt className="text-ink-muted">Price</dt>
                      <dd className="flex justify-end">{sparkOf(r)}</dd>
                    </dl>
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => setOpen(expanded ? undefined : r.address)}
                      className="mt-3 flex items-center gap-1 text-sm text-ink-muted hover:text-ink"
                    >
                      <Icon
                        name="chevronDown"
                        size={14}
                        className={cn("transition-transform", expanded && "rotate-180")}
                      />
                      {expanded ? "Hide details" : "Reserves, actions"}
                    </button>
                    {expanded && (
                      <div className="mt-3 border-t border-line pt-3">{detailsOf(r)}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : (
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Pools table">
          <table className="w-full min-w-[46rem] text-sm">
            <thead className="border-y border-line text-xs text-ink-muted">
              <tr>
                {header("label", "Pool", "text-left")}
                {header("tvl", "TVL")}
                {header(
                  "volume",
                  cov && !cov.full ? `Volume (${cov.label.replace(" of data", "")})` : "Volume 24h",
                )}
                {header("fees", "Fees")}
                <th
                  scope="col"
                  aria-sort={ariaSort("apr")}
                  className="px-3 py-2 text-right font-medium"
                >
                  <span className="inline-flex items-center gap-1">
                    {sortButton("apr", "Farm APR")}
                    <Tooltip content={aprTooltip}>
                      <button
                        type="button"
                        aria-label="How APR is estimated"
                        className="-m-1 inline-flex size-6 items-center justify-center text-ink-subtle hover:text-ink"
                      >
                        <Icon name="info" size={14} />
                      </button>
                    </Tooltip>
                  </span>
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Price
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-ink-muted">
                    No pools match "{query}".
                  </td>
                </tr>
              )}
              {rows.map((r) => {
                const expanded = open === r.address;
                return (
                  <Fragment key={r.address}>
                    <tr className="lift-row border-b border-line/60 hover:bg-panel-hover">
                      <td className="px-3 py-2.5">
                        <button
                          type="button"
                          aria-expanded={expanded}
                          onClick={() => setOpen(expanded ? undefined : r.address)}
                          className="flex items-center gap-2 font-medium"
                        >
                          <Icon
                            name="chevronDown"
                            size={14}
                            className={cn(
                              "text-ink-subtle transition-transform",
                              expanded && "rotate-180",
                            )}
                          />
                          <TokenIcon symbol={r.sym0} size={20} />
                          <TokenIcon symbol={r.sym1} size={20} />
                          {r.label}
                        </button>
                      </td>
                      <td className="num px-3 py-2.5 text-right">
                        {r.tvl !== undefined ? formatUsd(r.tvl, { compact: true }) : "—"}
                      </td>
                      <td className="num px-3 py-2.5 text-right">{volumeOf(r)}</td>
                      <td className="num px-3 py-2.5 text-right">{feesOf(r)}</td>
                      <td className="num px-3 py-2.5 text-right">{aprOf(r)}</td>
                      <td className="px-3 py-2.5">
                        <div className="flex justify-end">{sparkOf(r)}</div>
                      </td>
                    </tr>
                    {expanded && (
                      <tr className="border-b border-line bg-bg-raised/40">
                        <td colSpan={6} className="px-5 py-4">
                          {detailsOf(r)}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="border-t border-line p-4 text-xs text-ink-subtle">
        Prices come from the pools themselves with USDC as $1. TVL counts both reserves. Market
        prices in the details are from Chainlink feeds (AETH's is synthetic), shown only when fresh.
      </p>
    </Panel>
  );
}
