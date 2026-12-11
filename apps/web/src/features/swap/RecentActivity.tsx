import { useEffect } from "react";
import { useAccount, useConfig } from "wagmi";
import { Icon } from "@/components/ui/Icon";
import { Panel } from "@/components/ui/Panel";
import { Spinner } from "@/components/ui/Spinner";
import { chainLabel, explorerTxUrl } from "@/lib/chainMeta";
import { formatTimeAgo } from "@/lib/format";
import { waitForTx } from "@/lib/swap/execute";
import { selectActivity, useActivityStore } from "@/stores/activityStore";

/** Swaps and approvals for this chain + account, from localStorage (survives reloads). */
export function RecentActivity({ chainId }: { chainId: number }) {
  const { address } = useAccount();
  const config = useConfig();
  const ensureLoaded = useActivityStore((s) => s.ensureLoaded);
  const record = useActivityStore((s) => s.record);
  const entries = useActivityStore(selectActivity(chainId, address));

  useEffect(() => {
    if (address) ensureLoaded(chainId, address);
  }, [address, chainId, ensureLoaded]);

  // Pending entries from before a reload: find out how they ended.
  const pendingHashes = entries
    .filter((e) => e.status === "pending")
    .map((e) => e.hash)
    .join(",");
  useEffect(() => {
    if (!address || !pendingHashes) return;
    let cancelled = false;
    for (const e of entries.filter((x) => x.status === "pending")) {
      waitForTx(config, { chainId, hash: e.hash })
        .then((r) => {
          if (!cancelled)
            record(chainId, address, {
              ...e,
              status: r.status === "success" ? "confirmed" : "failed",
            });
        })
        .catch(() => undefined); // stays pending; retried on next visit
    }
    return () => {
      cancelled = true;
    };
    // entries is read through pendingHashes, which captures what matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingHashes, address, chainId, config, record]);

  return (
    <Panel aria-labelledby="activity-title">
      <h2 id="activity-title" className="font-display text-base font-semibold tracking-wide">
        Recent activity
      </h2>
      {!address ? (
        <p className="mt-3 text-sm text-ink-muted">
          Connect a wallet to see your transactions here.
        </p>
      ) : entries.length === 0 ? (
        <p className="mt-3 text-sm text-ink-muted">No transactions yet on {chainLabel(chainId)}.</p>
      ) : (
        <ul className="mt-3 flex flex-col divide-y divide-line">
          {entries.slice(0, 10).map((e) => {
            const href = explorerTxUrl(chainId, e.hash);
            return (
              <li key={e.hash} className="flex items-center gap-3 py-2.5 text-sm">
                {e.status === "pending" ? (
                  <Spinner className="size-4 text-secondary" label="Pending" />
                ) : e.status === "confirmed" ? (
                  <Icon name="check" size={16} className="text-positive" aria-label="Confirmed" />
                ) : (
                  <Icon name="alert" size={16} className="text-negative" aria-label="Failed" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{e.summary}</span>
                  <span className="text-xs text-ink-subtle">
                    {e.status === "pending"
                      ? "Pending"
                      : e.status === "confirmed"
                        ? "Confirmed"
                        : "Failed"}{" "}
                    · {formatTimeAgo(e.createdAt)}
                  </span>
                </span>
                {href && (
                  <a
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="View on explorer"
                    className="text-ink-muted hover:text-primary"
                  >
                    <Icon name="external" size={16} />
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
