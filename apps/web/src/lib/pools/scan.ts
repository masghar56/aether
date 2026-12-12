/**
 * Scans Swap + Sync logs of the deployment's pairs from `logScanFromBlock` (an RPC/L2 block
 * number) to the head, in adaptive chunks (public RPCs cap eth_getLogs ranges: a failed chunk
 * is halved and retried, successes grow it back). Results are cached per chain + factory in
 * localStorage, so later visits only scan new blocks. Swaps also carry their tx hash, log index and
 * trader (tx.from, one getTransaction per new tx, batched), for analytics (phase 10).
 */
import { getAbiItem, type Address, type PublicClient } from "viem";
import type { Config } from "wagmi";
import { getPublicClient } from "wagmi/actions";
import { aetherPairAbi } from "@/generated/abis";
import { readJson, writeJson } from "@/lib/safeStorage";
import type { SwapEvent, SyncEvent } from "./volume";

const SWAP = getAbiItem({ abi: aetherPairAbi, name: "Swap" });
const SYNC = getAbiItem({ abi: aetherPairAbi, name: "Sync" });

export const INITIAL_CHUNK = 5_000n;
export const MIN_CHUNK = 100n;
export const MAX_CHUNK = 50_000n;
/** Cap on cached events per chain (oldest dropped first; historyStart moves with them). */
export const MAX_CACHED_EVENTS = 20_000;

export interface ScanResult {
  readonly swaps: readonly SwapEvent[];
  readonly syncs: readonly SyncEvent[];
  /** Unix time history starts at: the scan-floor block, or the oldest kept event if trimmed. */
  readonly historyStart: number;
  readonly toBlock: number;
}

export interface ScanProgress {
  readonly fromBlock: number;
  readonly toBlock: number;
  readonly scannedTo: number;
}

/** v2 (phase 10) added tx, logIndex and trader to swaps; a v1 cache is rescanned. */
interface CacheV2 {
  v: 2;
  floor: number;
  historyStart: number;
  scannedTo: number;
  // bigint amounts as strings; trader "" = unknown
  swaps: [string, number, number, string, string, string, string, string, number, string][];
  syncs: [string, number, number, string, string][];
}

export function poolLogsCacheKey(chainId: number, factory: Address) {
  return `aether.poolLogs.${chainId}.${factory.toLowerCase()}`;
}

function loadCache(chainId: number, factory: Address, floor: number): CacheV2 | undefined {
  return readJson(poolLogsCacheKey(chainId, factory), (raw) => {
    const c = raw as Partial<CacheV2>;
    if (c.v !== 2 || c.floor !== floor || !Array.isArray(c.swaps) || !Array.isArray(c.syncs))
      return undefined;
    return c as CacheV2;
  });
}

export async function scanPoolLogs(
  config: Config,
  p: {
    chainId: number;
    factory: Address;
    pairs: readonly Address[];
    fromBlock: number;
    onProgress?: (p: ScanProgress) => void;
    signal?: AbortSignal;
    useCache?: boolean;
  },
): Promise<ScanResult> {
  const client = getPublicClient(config, { chainId: p.chainId });
  if (!client) throw new Error(`No client for chain ${p.chainId}`);
  return scanWithClient(client, p);
}

/** The RPC surface the scan needs (a viem PublicClient; a fake one in unit tests). */
export type ScanClient = Pick<
  PublicClient,
  "getBlockNumber" | "getBlock" | "getLogs" | "getTransaction"
>;

export async function scanWithClient(
  client: ScanClient,
  p: Omit<Parameters<typeof scanPoolLogs>[1], never>,
): Promise<ScanResult> {
  const head = Number(await client.getBlockNumber());
  const cache = p.useCache === false ? undefined : loadCache(p.chainId, p.factory, p.fromBlock);

  let historyStart = cache?.historyStart;
  if (historyStart === undefined) {
    const floorBlock = await client.getBlock({ blockNumber: BigInt(p.fromBlock) });
    historyStart = Number(floorBlock.timestamp);
  }
  const swaps: SwapEvent[] = (cache?.swaps ?? []).map(
    ([pair, block, time, a0i, a1i, a0o, a1o, tx, logIndex, trader]) => ({
      pair,
      block,
      time,
      amount0In: BigInt(a0i),
      amount1In: BigInt(a1i),
      amount0Out: BigInt(a0o),
      amount1Out: BigInt(a1o),
      tx,
      logIndex,
      trader: trader || undefined,
    }),
  );
  const syncs: SyncEvent[] = (cache?.syncs ?? []).map(([pair, block, time, r0, r1]) => ({
    pair,
    block,
    time,
    reserve0: BigInt(r0),
    reserve1: BigInt(r1),
  }));

  let from = BigInt(cache ? cache.scannedTo + 1 : p.fromBlock);
  const to = BigInt(head);
  let chunk = INITIAL_CHUNK;
  const times = new Map<bigint, number>();
  const senders = new Map<string, string>();
  p.onProgress?.({ fromBlock: p.fromBlock, toBlock: head, scannedTo: Number(from) - 1 });

  while (from <= to && p.pairs.length > 0) {
    p.signal?.throwIfAborted();
    const end = from + chunk - 1n < to ? from + chunk - 1n : to;
    let logs;
    try {
      logs = await client.getLogs({
        address: [...p.pairs],
        events: [SWAP, SYNC],
        fromBlock: from,
        toBlock: end,
      });
    } catch (e) {
      if (chunk <= MIN_CHUNK) throw e;
      chunk = chunk / 2n > MIN_CHUNK ? chunk / 2n : MIN_CHUNK;
      continue;
    }
    // Timestamps for the blocks that had events (batched by the transport).
    const missing = [...new Set(logs.map((l) => l.blockNumber))].filter((b) => !times.has(b));
    const blocks = await Promise.all(missing.map((b) => client.getBlock({ blockNumber: b })));
    blocks.forEach((b, i) => times.set(missing[i] as bigint, Number(b.timestamp)));
    // Traders: tx.from of each new swap tx. Best effort: an RPC that refuses leaves it unknown.
    const swapTxs = [
      ...new Set(logs.filter((l) => l.eventName === "Swap").map((l) => l.transactionHash)),
    ].filter((h) => !senders.has(h));
    const txs = await Promise.all(
      swapTxs.map((hash) => client.getTransaction({ hash }).catch(() => undefined)),
    );
    txs.forEach((t, i) => {
      if (t) senders.set(swapTxs[i] as string, t.from.toLowerCase());
    });
    for (const log of logs) {
      const base = {
        pair: log.address.toLowerCase(),
        block: Number(log.blockNumber),
        time: times.get(log.blockNumber) ?? 0,
      };
      if (log.eventName === "Swap") {
        swaps.push({
          ...base,
          amount0In: log.args.amount0In ?? 0n,
          amount1In: log.args.amount1In ?? 0n,
          amount0Out: log.args.amount0Out ?? 0n,
          amount1Out: log.args.amount1Out ?? 0n,
          tx: log.transactionHash,
          logIndex: log.logIndex,
          trader: senders.get(log.transactionHash),
        });
      } else if (log.eventName === "Sync") {
        syncs.push({
          ...base,
          reserve0: BigInt(log.args.reserve0 ?? 0),
          reserve1: BigInt(log.args.reserve1 ?? 0),
        });
      }
    }
    p.onProgress?.({ fromBlock: p.fromBlock, toBlock: head, scannedTo: Number(end) });
    from = end + 1n;
    if (chunk * 2n <= MAX_CHUNK) chunk *= 2n;
  }

  // Trim to the cap, oldest first; if trimmed, history (honestly) starts at the oldest kept event.
  const total = swaps.length + syncs.length;
  if (total > MAX_CACHED_EVENTS) {
    const all = [...swaps.map((e) => e.block), ...syncs.map((e) => e.block)].sort((a, b) => a - b);
    const cutoff = all[total - MAX_CACHED_EVENTS] ?? 0;
    const keep = <T extends { block: number }>(xs: T[]) => xs.filter((x) => x.block >= cutoff);
    swaps.splice(0, swaps.length, ...keep(swaps));
    syncs.splice(0, syncs.length, ...keep(syncs));
    const oldest = Math.min(...swaps.map((e) => e.time), ...syncs.map((e) => e.time));
    if (Number.isFinite(oldest)) historyStart = Math.max(historyStart, oldest);
  }

  if (p.useCache !== false) {
    const c: CacheV2 = {
      v: 2,
      floor: p.fromBlock,
      historyStart,
      scannedTo: head,
      swaps: swaps.map((e) => [
        e.pair,
        e.block,
        e.time,
        e.amount0In.toString(),
        e.amount1In.toString(),
        e.amount0Out.toString(),
        e.amount1Out.toString(),
        e.tx ?? "",
        e.logIndex ?? 0,
        e.trader ?? "",
      ]),
      syncs: syncs.map((e) => [
        e.pair,
        e.block,
        e.time,
        e.reserve0.toString(),
        e.reserve1.toString(),
      ]),
    };
    writeJson(poolLogsCacheKey(p.chainId, p.factory), c);
  }
  return { swaps, syncs, historyStart, toBlock: head };
}
