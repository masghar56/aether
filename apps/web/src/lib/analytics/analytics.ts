/**
 * PURE protocol analytics from the shared Swap/Sync scan (lib/pools/scan.ts) and pool-derived
 * prices. Nothing is extrapolated: every figure carries the window its data actually covers, and
 * charts say how many points they have over how long.
 */
import { formatUnits } from "viem";
import {
  aggregateActivity,
  coverageLabel,
  DAY,
  formatDuration,
  type PairMeta,
  type SwapEvent,
  type SyncEvent,
} from "@/lib/pools/volume";

const units = (raw: bigint, decimals: number) => Number(formatUnits(raw, decimals));

export interface ProtocolStats {
  readonly tvlUsd: number | undefined;
  readonly volume24hUsd: number;
  readonly fees24hUsd: number;
  /** Distinct transactions with at least one swap (a multi-hop swap counts once). */
  readonly trades24h: number;
  /** Distinct tx senders; undefined when the scan couldn't identify any. */
  readonly traders24h: number | undefined;
  /** Some swaps in the window have no known sender: traders is a lower bound. */
  readonly tradersPartial: boolean;
  readonly coverageSec: number;
  readonly coverage: { full: boolean; label: string };
}

export function protocolStats(p: {
  swaps: readonly SwapEvent[];
  pairs: readonly PairMeta[];
  prices: ReadonlyMap<string, number>;
  now: number;
  historyStart: number;
  tvlUsd: number | undefined;
}): ProtocolStats {
  const agg = aggregateActivity(p.swaps, p.pairs, p.prices, p.now, p.historyStart);
  let volume = 0;
  for (const a of agg.values()) volume += a.volume24hUsd;
  const windowStart = p.now - DAY;
  const inWindow = p.swaps.filter((e) => e.time >= windowStart);
  const txs = new Set(inWindow.map((e, i) => e.tx ?? `event-${i}`));
  const traders = new Set(inWindow.flatMap((e) => (e.trader ? [e.trader] : [])));
  const coverageSec = Math.max(0, p.now - Math.max(windowStart, p.historyStart));
  return {
    tvlUsd: p.tvlUsd,
    volume24hUsd: volume,
    fees24hUsd: volume * 0.003,
    trades24h: txs.size,
    traders24h: inWindow.length > 0 && traders.size === 0 ? undefined : traders.size,
    tradersPartial: inWindow.some((e) => !e.trader) && traders.size > 0,
    coverageSec,
    coverage: coverageLabel(coverageSec),
  };
}

// ─────────────────────────── time series ───────────────────────────

export interface Point {
  /** Unix seconds (bucket start). */
  readonly time: number;
  readonly value: number;
}

const BUCKETS: readonly number[] = [60, 300, 900, 3600, 4 * 3600, DAY];

/** The smallest bucket that keeps the series at ≤ `maxBuckets`. */
export function chooseBucketSec(spanSec: number, maxBuckets = 200): number {
  for (const b of BUCKETS) if (spanSec / b <= maxBuckets) return b;
  return DAY;
}

const bucketOf = (t: number, b: number) => Math.floor(t / b) * b;

function swapUsd(e: SwapEvent, m: PairMeta, prices: ReadonlyMap<string, number>): number {
  const p0 = prices.get(m.token0.toLowerCase());
  const p1 = prices.get(m.token1.toLowerCase());
  const inUsd =
    (p0 !== undefined ? units(e.amount0In, m.decimals0) * p0 : 0) +
    (p1 !== undefined ? units(e.amount1In, m.decimals1) * p1 : 0);
  if (inUsd > 0) return inUsd;
  return (
    (p0 !== undefined ? units(e.amount0Out, m.decimals0) * p0 : 0) +
    (p1 !== undefined ? units(e.amount1Out, m.decimals1) * p1 : 0)
  );
}

/**
 * USD volume per bucket from historyStart to now. Empty buckets are real zeros (we scanned
 * them and nothing traded), so they're included, not skipped.
 */
export function volumeSeries(p: {
  swaps: readonly SwapEvent[];
  pairs: readonly PairMeta[];
  prices: ReadonlyMap<string, number>;
  historyStart: number;
  now: number;
  bucketSec?: number;
}): { points: Point[]; bucketSec: number } {
  const span = Math.max(1, p.now - p.historyStart);
  const b = p.bucketSec ?? chooseBucketSec(span);
  const meta = new Map(p.pairs.map((m) => [m.address.toLowerCase(), m]));
  const sums = new Map<number, number>();
  for (const e of p.swaps) {
    const m = meta.get(e.pair);
    if (!m || e.time < p.historyStart) continue;
    const k = bucketOf(e.time, b);
    sums.set(k, (sums.get(k) ?? 0) + swapUsd(e, m, p.prices));
  }
  const points: Point[] = [];
  for (let t = bucketOf(p.historyStart, b); t <= bucketOf(p.now, b); t += b)
    points.push({ time: t, value: sums.get(t) ?? 0 });
  return { points, bucketSec: b };
}

/**
 * Total value locked over time: replays Sync events (the reserves after every change), valuing
 * all pools at *today's* pool-derived prices, so the line shows liquidity moving, not price
 * moves. One point per bucket that had a Sync; nothing between them is invented.
 */
export function tvlSeries(p: {
  syncs: readonly SyncEvent[];
  pairs: readonly PairMeta[];
  prices: ReadonlyMap<string, number>;
  bucketSec: number;
}): Point[] {
  const meta = new Map(p.pairs.map((m) => [m.address.toLowerCase(), m]));
  const valueOf = (pair: string, r0: bigint, r1: bigint) => {
    const m = meta.get(pair);
    if (!m) return 0;
    const p0 = p.prices.get(m.token0.toLowerCase());
    const p1 = p.prices.get(m.token1.toLowerCase());
    if (p0 === undefined || p1 === undefined) return 0;
    return units(r0, m.decimals0) * p0 + units(r1, m.decimals1) * p1;
  };
  const latest = new Map<string, number>();
  const byBucket = new Map<number, number>();
  const sorted = [...p.syncs].sort((a, b) => a.block - b.block);
  for (const s of sorted) {
    latest.set(s.pair, valueOf(s.pair, s.reserve0, s.reserve1));
    let tvl = 0;
    for (const v of latest.values()) tvl += v;
    byBucket.set(bucketOf(s.time, p.bucketSec), tvl);
  }
  return [...byBucket.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([time, value]) => ({ time, value }));
}

/** "4 points over 37 min" (and whether to call it sparse) for a chart caption. */
export function describeSeries(
  points: readonly Point[],
  spanSec: number,
  bucketSec: number,
): { caption: string; sparse: boolean } {
  const n = points.length;
  const per = `${formatDuration(bucketSec)} buckets`;
  if (n === 0) return { caption: "No data yet", sparse: true };
  return {
    caption: `${n} point${n === 1 ? "" : "s"} over ${formatDuration(spanSec)} (${per})`,
    sparse: n < 10 || spanSec < DAY,
  };
}

// ─────────────────────────── swap feed ───────────────────────────

export interface FeedPair extends PairMeta {
  readonly label: string;
  readonly symbol0: string;
  readonly symbol1: string;
}

export interface SwapRow {
  readonly id: string;
  readonly pairLabel: string;
  readonly trader: string | undefined;
  readonly symbolIn: string;
  readonly amountIn: bigint;
  readonly decimalsIn: number;
  readonly symbolOut: string;
  readonly amountOut: bigint;
  readonly decimalsOut: number;
  readonly time: number;
  readonly block: number;
  readonly tx: string | undefined;
}

/**
 * A Swap event as "trader swapped X A for Y B". The input side is the token with amountIn > 0.
 * If both have one (a flash swap repaid in both tokens), the side that also had output is taken
 * as the output side.
 */
export function decodeSwapRow(e: SwapEvent, pair: FeedPair): SwapRow {
  const inIs0 = e.amount0In > 0n && !(e.amount1In > 0n && e.amount0Out > 0n);
  return {
    id: `${e.tx ?? e.block}:${e.logIndex ?? 0}`,
    pairLabel: pair.label,
    trader: e.trader,
    symbolIn: inIs0 ? pair.symbol0 : pair.symbol1,
    amountIn: inIs0 ? e.amount0In : e.amount1In,
    decimalsIn: inIs0 ? pair.decimals0 : pair.decimals1,
    symbolOut: inIs0 ? pair.symbol1 : pair.symbol0,
    amountOut: inIs0 ? e.amount1Out : e.amount0Out,
    decimalsOut: inIs0 ? pair.decimals1 : pair.decimals0,
    time: e.time,
    block: e.block,
    tx: e.tx,
  };
}

/** The last `n` swaps, newest first. */
export function recentSwapRows(
  swaps: readonly SwapEvent[],
  pairs: readonly FeedPair[],
  n = 20,
): SwapRow[] {
  const meta = new Map(pairs.map((m) => [m.address.toLowerCase(), m]));
  return [...swaps]
    .sort((a, b) => b.block - a.block || (b.logIndex ?? 0) - (a.logIndex ?? 0))
    .flatMap((e) => {
      const m = meta.get(e.pair);
      return m ? [decodeSwapRow(e, m)] : [];
    })
    .slice(0, n);
}

/** Top pools by a metric, descending, unpriced last. */
export function topBy<T>(rows: readonly T[], value: (r: T) => number | undefined, n = 5): T[] {
  return [...rows].sort((a, b) => (value(b) ?? -1) - (value(a) ?? -1)).slice(0, n);
}

/** A pool's TVL at pool-derived prices; undefined when either side has no price. */
export function poolTvlUsd(
  r: { token0: string; token1: string; reserve0: bigint; reserve1: bigint },
  m: PairMeta,
  prices: ReadonlyMap<string, number>,
): number | undefined {
  const p0 = prices.get(r.token0.toLowerCase());
  const p1 = prices.get(r.token1.toLowerCase());
  if (p0 === undefined || p1 === undefined) return undefined;
  return units(r.reserve0, m.decimals0) * p0 + units(r.reserve1, m.decimals1) * p1;
}
