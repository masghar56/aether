/**
 * Scans Swap + Sync logs of the deployment's pairs from `logScanFromBlock` (an RPC/L2 block
 * number) to the head, in adaptive chunks (public RPCs cap eth_getLogs ranges: a failed chunk
 * is halved and retried, successes grow it back). Results are cached per chain + factory in
 * localStorage, so later visits only scan new blocks.
 */
import { getAbiItem, type Address } from "viem";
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

interface CacheV1 {
  v: 1;
  floor: number;
  historyStart: number;
  scannedTo: number;
  // bigint amounts as strings
  swaps: [string, number, number, string, string, string, string][];
  syncs: [string, number, number, string, string][];
}

function cacheKey(chainId: number, factory: Address) {
  return `aether.poolLogs.${chainId}.${factory.toLowerCase()}`;
}

function loadCache(chainId: number, factory: Address, floor: number): CacheV1 | undefined {
  return readJson(cacheKey(chainId, factory), (raw) => {
    const c = raw as Partial<CacheV1>;
    if (c.v !== 1 || c.floor !== floor || !Array.isArray(c.swaps) || !Array.isArray(c.syncs))
      return undefined;
    return c as CacheV1;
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
  const head = Number(await client.getBlockNumber());
  const cache = p.useCache === false ? undefined : loadCache(p.chainId, p.factory, p.fromBlock);

  let historyStart = cache?.historyStart;
  if (historyStart === undefined) {
    const floorBlock = await client.getBlock({ blockNumber: BigInt(p.fromBlock) });
    historyStart = Number(floorBlock.timestamp);
  }
  const swaps: SwapEvent[] = (cache?.swaps ?? []).map(
    ([pair, block, time, a0i, a1i, a0o, a1o]) => ({
      pair,
      block,
      time,
      amount0In: BigInt(a0i),
      amount1In: BigInt(a1i),
      amount0Out: BigInt(a0o),
      amount1Out: BigInt(a1o),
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
    const c: CacheV1 = {
      v: 1,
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
      ]),
      syncs: syncs.map((e) => [
        e.pair,
        e.block,
        e.time,
        e.reserve0.toString(),
        e.reserve1.toString(),
      ]),
    };
    writeJson(cacheKey(p.chainId, p.factory), c);
  }
  return { swaps, syncs, historyStart, toBlock: head };
}
