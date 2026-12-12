/**
 * Pool activity from Swap/Sync logs: 24h volume and fees, honest coverage labels, sparklines.
 * Pure: the log scanning lives in scan.ts.
 */
export interface SwapEvent {
  readonly pair: string; // lowercased address
  readonly block: number;
  readonly time: number; // unix seconds
  readonly amount0In: bigint;
  readonly amount1In: bigint;
  readonly amount0Out: bigint;
  readonly amount1Out: bigint;
  /** Transaction hash and log index (scans since phase 10; absent in hand-built test events). */
  readonly tx?: string;
  readonly logIndex?: number;
  /** The transaction's sender (tx.from), lowercased: the trader, even when `to` is the router. */
  readonly trader?: string;
}

export interface SyncEvent {
  readonly pair: string;
  readonly block: number;
  readonly time: number;
  readonly reserve0: bigint;
  readonly reserve1: bigint;
}

export interface PairMeta {
  readonly address: string;
  readonly token0: string;
  readonly token1: string;
  readonly decimals0: number;
  readonly decimals1: number;
}

export const DAY = 86_400;
export const LP_FEE_RATE = 0.003;

export interface PairActivity {
  readonly volume24hUsd: number;
  readonly fees24hUsd: number;
  readonly swaps24h: number;
  /** Seconds of history the 24h figures actually cover (< DAY right after a deploy). */
  readonly coverageSec: number;
  /** Some swaps in the window couldn't be priced (no USDC route for either token). */
  readonly unpriced: boolean;
}

const units = (raw: bigint, decimals: number) => Number(raw) / 10 ** decimals;

/**
 * Sums the last 24h of swaps per pair. Volume = USD value of what went in (the priced side; if
 * neither input side has a price, the priced output side). Fees = 0.30% of volume.
 * `historyStart` = when log history begins (the deploy block's time): before that there's no
 * data, so coverage is shorter than a day and is reported as such, never scaled up.
 */
export function aggregateActivity(
  events: readonly SwapEvent[],
  pairs: readonly PairMeta[],
  prices: ReadonlyMap<string, number>,
  now: number,
  historyStart: number,
): Map<string, PairActivity> {
  const windowStart = now - DAY;
  const coverageSec = Math.max(0, now - Math.max(windowStart, historyStart));
  const out = new Map<string, PairActivity>();
  for (const p of pairs) {
    const key = p.address.toLowerCase();
    const p0 = prices.get(p.token0.toLowerCase());
    const p1 = prices.get(p.token1.toLowerCase());
    let volume = 0;
    let swaps = 0;
    let unpriced = false;
    for (const e of events) {
      if (e.pair !== key || e.time < windowStart) continue;
      swaps++;
      const inUsd =
        (p0 !== undefined ? units(e.amount0In, p.decimals0) * p0 : 0) +
        (p1 !== undefined ? units(e.amount1In, p.decimals1) * p1 : 0);
      const inPriced =
        (e.amount0In > 0n && p0 !== undefined) || (e.amount1In > 0n && p1 !== undefined);
      if (inPriced) {
        volume += inUsd;
      } else {
        const outUsd =
          (p0 !== undefined ? units(e.amount0Out, p.decimals0) * p0 : 0) +
          (p1 !== undefined ? units(e.amount1Out, p.decimals1) * p1 : 0);
        if (outUsd === 0) unpriced = true;
        volume += outUsd;
      }
    }
    out.set(key, {
      volume24hUsd: volume,
      fees24hUsd: volume * LP_FEE_RATE,
      swaps24h: swaps,
      coverageSec,
      unpriced,
    });
  }
  return out;
}

export function formatDuration(sec: number): string {
  if (sec < 60) return `${Math.max(0, Math.round(sec))} s`;
  if (sec < 3600) return `${Math.round(sec / 60)} min`;
  return `${Math.round((sec / 3600) * 10) / 10} h`.replace(".0 h", " h");
}

/** "24h" when a full day is covered, else exactly how much: "last 37 min of data". */
export function coverageLabel(coverageSec: number): { full: boolean; label: string } {
  if (coverageSec >= DAY) return { full: true, label: "24h" };
  return { full: false, label: `last ${formatDuration(coverageSec)} of data` };
}

/**
 * Price series (token1 per token0, display units) from a pair's Sync events, oldest first,
 * thinned to at most `maxPoints` (always keeping the latest). Few points is fine: the chart
 * draws what exists, a single point is a dot, none means "no trades yet".
 */
export function sparklineSeries(
  syncs: readonly SyncEvent[],
  pair: PairMeta,
  maxPoints = 40,
): number[] {
  const key = pair.address.toLowerCase();
  const prices = syncs
    .filter((s) => s.pair === key && s.reserve0 > 0n && s.reserve1 > 0n)
    .sort((a, b) => a.block - b.block)
    .map((s) => units(s.reserve1, pair.decimals1) / units(s.reserve0, pair.decimals0));
  if (prices.length <= maxPoints) return prices;
  const step = prices.length / maxPoints;
  const out: number[] = [];
  for (let i = 0; i < maxPoints - 1; i++) out.push(prices[Math.floor(i * step)] as number);
  out.push(prices[prices.length - 1] as number);
  return out;
}
