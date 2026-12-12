import { useEffect, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import type { Address } from "viem";
import { useConfig } from "wagmi";
import { getTransactionReceipt } from "wagmi/actions";
import { Icon } from "@/components/ui/Icon";
import { Panel } from "@/components/ui/Panel";
import { chainLabel, explorerTxUrl } from "@/lib/chainMeta";
import { DEPLOYED_CHAIN_IDS } from "@/lib/deployedChains";
import { formatTimeAgo } from "@/lib/format";
import type { ActivityEntry } from "@/lib/swap/history";
import { useActivityStore } from "@/stores/activityStore";
import { activityKey } from "@/lib/swap/history";

type OnChain = { status: "success" | "reverted"; block: bigint } | { status: "notFound" };

/**
 * The locally stored history (swaps, liquidity, farm, faucet) from every deployed chain, each
 * row re-checked against its chain: mined block and success/revert, or "not found" for a tx the
 * node no longer knows (dropped, or a local node that was restarted).
 */
export function ActivityPanel({ account }: { account: Address }) {
  const config = useConfig();
  const ensureLoaded = useActivityStore((s) => s.ensureLoaded);
  const record = useActivityStore((s) => s.record);
  const clear = useActivityStore((s) => s.clear);
  const lists = useActivityStore((s) => s.lists);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    for (const id of DEPLOYED_CHAIN_IDS) ensureLoaded(id, account);
  }, [account, ensureLoaded]);

  const entries: ActivityEntry[] = DEPLOYED_CHAIN_IDS.flatMap(
    (id) => lists[activityKey(id, account)] ?? [],
  ).sort((a, b) => b.createdAt - a.createdAt);

  const receipts = useQueries({
    queries: entries.map((e) => ({
      queryKey: ["aether", "activityReceipt", e.chainId, e.hash],
      queryFn: async (): Promise<OnChain> => {
        try {
          const r = await getTransactionReceipt(config, { chainId: e.chainId, hash: e.hash });
          return { status: r.status, block: r.blockNumber };
        } catch {
          return { status: "notFound" };
        }
      },
      staleTime: 60_000,
    })),
  });

  // A pending entry whose receipt has turned up: settle it in the stored history.
  const settled = receipts
    .map((q, i) => [q.data, entries[i]] as const)
    .filter(([d, e]) => e?.status === "pending" && d && d.status !== "notFound");
  const settledKey = settled.map(([, e]) => e?.hash).join(",");
  useEffect(() => {
    for (const [d, e] of settled) {
      if (!e || !d || d.status === "notFound") continue;
      record(e.chainId, account, { ...e, status: d.status === "success" ? "confirmed" : "failed" });
    }
    // settled is derived from settledKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settledKey, account, record]);

  return (
    <Panel aria-label="Activity" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-base font-semibold tracking-wide">Activity</h2>
        {entries.length > 0 &&
          (confirmClear ? (
            <span className="flex items-center gap-2 text-xs">
              Clear the local history? (Nothing on-chain changes.)
              <button
                type="button"
                className="text-negative underline"
                onClick={() => {
                  for (const id of DEPLOYED_CHAIN_IDS) clear(id, account);
                  setConfirmClear(false);
                }}
              >
                Clear
              </button>
              <button type="button" className="underline" onClick={() => setConfirmClear(false)}>
                Cancel
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="text-xs text-ink-muted underline hover:text-ink"
              onClick={() => setConfirmClear(true)}
            >
              Clear history
            </button>
          ))}
      </div>
      {entries.length === 0 ? (
        <p className="text-sm text-ink-muted">
          No transactions from this browser yet. History is kept locally, per chain and account.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line/60 text-sm">
          {entries.map((e, i) => {
            const chain = receipts[i]?.data;
            const href = explorerTxUrl(e.chainId, e.hash);
            return (
              <li
                key={`${e.chainId}-${e.hash}`}
                className="flex items-start justify-between gap-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate">{e.summary}</p>
                  <p className="text-xs text-ink-muted">
                    {chainLabel(e.chainId)} · {formatTimeAgo(e.createdAt)} ·{" "}
                    {chain === undefined
                      ? "checking…"
                      : chain.status === "notFound"
                        ? e.status === "pending"
                          ? "pending (not mined yet)"
                          : "not found on-chain"
                        : chain.status === "success"
                          ? `confirmed in block ${chain.block.toString()}`
                          : `reverted in block ${chain.block.toString()}`}
                  </p>
                </div>
                {href ? (
                  <a
                    href={href}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex shrink-0 items-center gap-1 text-xs text-primary"
                  >
                    Explorer <Icon name="external" size={12} />
                  </a>
                ) : (
                  <span className="shrink-0 text-xs text-ink-subtle">local chain</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
