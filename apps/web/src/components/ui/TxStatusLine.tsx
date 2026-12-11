import { Icon } from "@/components/ui/Icon";
import { Spinner } from "@/components/ui/Spinner";
import type { TxState } from "@/hooks/useTxRunner";
import { explorerTxUrl } from "@/lib/chainMeta";
import { cn } from "@/lib/cn";

/** Compact lifecycle line for the last transaction of a panel: signing / pending / done / failed. */
export function TxStatusLine({ tx, chainId }: { tx: TxState; chainId: number }) {
  if (tx.phase === "idle") return null;
  const href = tx.hash ? explorerTxUrl(chainId, tx.hash) : undefined;
  return (
    <div
      role={tx.phase === "failed" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-sm",
        tx.phase === "failed"
          ? "border-negative/30 bg-negative-soft text-negative"
          : "border-line bg-panel text-ink-muted",
      )}
    >
      {tx.phase === "signing" || tx.phase === "pending" ? (
        <Spinner className="mt-0.5 size-4 text-secondary" />
      ) : tx.phase === "confirmed" ? (
        <Icon name="check" size={16} className="mt-0.5 text-positive" />
      ) : (
        <Icon name="alert" size={16} className="mt-0.5" />
      )}
      <div className="min-w-0 flex-1">
        <p className={tx.phase === "failed" ? undefined : "text-ink"}>
          {tx.phase === "signing"
            ? "Waiting for your wallet…"
            : tx.phase === "pending"
              ? "Submitted, waiting to be mined…"
              : tx.phase === "confirmed"
                ? "Confirmed"
                : (tx.error ?? "Failed")}
        </p>
        {tx.summary && <p className="truncate text-xs">{tx.summary}</p>}
      </div>
      {href && (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-xs font-medium text-primary"
        >
          Explorer <Icon name="external" size={12} />
        </a>
      )}
    </div>
  );
}
