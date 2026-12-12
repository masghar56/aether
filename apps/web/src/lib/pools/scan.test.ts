import { beforeEach, describe, expect, it } from "vitest";
import type { Address } from "viem";
import { poolLogsCacheKey, scanWithClient, type ScanClient } from "./scan";

const FACTORY = "0x00000000000000000000000000000000000000f1" as Address;
const PAIR = "0x00000000000000000000000000000000000000aa" as Address;
const CHAIN = 999;

/**
 * A fake RPC: blocks 0..head, one Swap every 1000 blocks; getLogs refuses ranges over `maxRange`
 * (like public RPCs do), so the scanner has to halve its chunk.
 */
function fakeClient(opts: { head: number; maxRange: number }) {
  const calls: { from: number; to: number; ok: boolean }[] = [];
  const client = {
    head: opts.head,
    getBlockNumber: async () => BigInt(client.head),
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
      timestamp: 1_000_000n + blockNumber * 2n,
    }),
    getTransaction: async ({ hash }: { hash: string }) => ({
      from: `0x${hash.slice(-40)}`.toUpperCase().replace("0X", "0x"),
    }),
    getLogs: async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) => {
      const from = Number(fromBlock);
      const to = Number(toBlock);
      const ok = to - from + 1 <= opts.maxRange;
      calls.push({ from, to, ok });
      if (!ok) throw new Error("range too large");
      const logs = [];
      for (let b = Math.ceil(from / 1000) * 1000; b <= to; b += 1000) {
        if (b === 0) continue;
        logs.push({
          eventName: "Swap",
          address: PAIR,
          blockNumber: BigInt(b),
          transactionHash: `0x${b.toString(16).padStart(64, "0")}`,
          logIndex: 0,
          args: { amount0In: 1n, amount1In: 0n, amount0Out: 0n, amount1Out: 1n },
        });
      }
      return logs;
    },
  };
  return { client, calls };
}

const scan = (client: unknown, extra: object = {}) =>
  scanWithClient(client as ScanClient, {
    chainId: CHAIN,
    factory: FACTORY,
    pairs: [PAIR],
    fromBlock: 0,
    ...extra,
  });

beforeEach(() => localStorage.clear());

describe("log scan chunking and cache", () => {
  it("halves the chunk on a refused range, then grows it back, covering every block once", async () => {
    const { client, calls } = fakeClient({ head: 12_000, maxRange: 2_000 });
    const res = await scan(client);
    const okCalls = calls.filter((c) => c.ok);
    // The first 5000-block chunk is refused, then 2500, then 1250 succeeds.
    expect(calls.slice(0, 3).map((c) => c.to - c.from + 1)).toEqual([5000, 2500, 1250]);
    // Contiguous, non-overlapping coverage of 0..head.
    expect(okCalls[0]?.from).toBe(0);
    for (let i = 1; i < okCalls.length; i++)
      expect(okCalls[i]?.from).toBe((okCalls[i - 1]?.to ?? 0) + 1);
    expect(okCalls.at(-1)?.to).toBe(12_000);
    expect(res.swaps.map((s) => s.block)).toEqual([
      1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 11000, 12000,
    ]);
    // Phase 10 fields: tx, trader (tx.from, lowercased)
    expect(res.swaps[0]?.tx).toMatch(/^0x0+3e8$/);
    expect(res.swaps[0]?.trader).toMatch(/^0x[0-9a-f]{40}$/);
  });

  it("a second scan reads only the new blocks from the cache", async () => {
    const { client, calls } = fakeClient({ head: 3_000, maxRange: 100_000 });
    await scan(client);
    expect(localStorage.getItem(poolLogsCacheKey(CHAIN, FACTORY))).toContain('"v":2');
    calls.length = 0;
    client.head = 4_500;
    const res = await scan(client);
    expect(calls).toEqual([{ from: 3001, to: 4500, ok: true }]);
    expect(res.swaps.map((s) => s.block)).toEqual([1000, 2000, 3000, 4000]);
    expect(res.swaps[0]?.trader).toBeDefined(); // restored from the cache
  });

  it("ignores a v1 cache from before phase 10 and rescans", async () => {
    localStorage.setItem(
      poolLogsCacheKey(CHAIN, FACTORY),
      JSON.stringify({ v: 1, floor: 0, historyStart: 0, scannedTo: 3000, swaps: [], syncs: [] }),
    );
    const { client, calls } = fakeClient({ head: 3_000, maxRange: 100_000 });
    const res = await scan(client);
    expect(calls[0]?.from).toBe(0);
    expect(res.swaps).toHaveLength(3);
  });
});
