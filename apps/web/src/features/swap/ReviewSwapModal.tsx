import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Modal } from "@/components/ui/Modal";
import { DrawnCheck, OrbitLoader } from "@/components/ui/TxStateIcon";
import { TokenIcon } from "@/components/ui/TokenIcon";
import { explorerTxUrl } from "@/lib/chainMeta";
import { formatTokenAmount } from "@/lib/format";
import type { SwapToken } from "@/lib/swap/tokens";
import type { TxState } from "./useSwapExecution";

function ExplorerLink({ chainId, hash }: { chainId: number; hash: string | undefined }) {
  const href = hash ? explorerTxUrl(chainId, hash) : undefined;
  if (!hash) return null;
  if (!href) return <p className="num text-xs break-all text-ink-subtle">Tx {hash}</p>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:text-primary-strong"
    >
      View on explorer <Icon name="external" size={14} />
    </a>
  );
}

function AmountLine({ label, amount, token }: { label: string; amount: bigint; token: SwapToken }) {
  return (
    <div className="flex items-center justify-between rounded-xl bg-bg-raised/60 p-3">
      <span className="text-sm text-ink-muted">{label}</span>
      <span className="flex items-center gap-2">
        <span className="num text-lg">{formatTokenAmount(amount, token.decimals)}</span>
        <TokenIcon symbol={token.symbol} size={22} />
        <span className="font-medium">{token.symbol}</span>
      </span>
    </div>
  );
}

/**
 * Review step (skipped in expert mode) and the transaction lifecycle in one dialog:
 * review → signing → pending → confirmed | failed, each with its own content.
 */
export function ReviewSwapModal(p: {
  open: boolean;
  onClose: () => void;
  /** Where focus goes when the modal closes (the amount field). */
  returnFocus?: () => HTMLElement | null;
  chainId: number;
  tx: TxState;
  tokenIn: SwapToken;
  tokenOut: SwapToken;
  amountIn: bigint;
  amountOut: bigint;
  details: ReactNode;
  onConfirm: () => void;
  onRetry: () => void;
}) {
  const { tx } = p;
  const busy = tx.phase === "signing" || tx.phase === "pending";
  const title =
    tx.phase === "idle"
      ? "Review swap"
      : tx.phase === "signing"
        ? "Confirm in your wallet"
        : tx.phase === "pending"
          ? "Swap submitted"
          : tx.phase === "confirmed"
            ? "Swap confirmed"
            : "Swap failed";

  return (
    <Modal open={p.open} onClose={p.onClose} title={title} returnFocus={p.returnFocus}>
      <div className="flex flex-col gap-4">
        {tx.phase === "idle" && (
          <>
            <AmountLine label="You pay" amount={p.amountIn} token={p.tokenIn} />
            <AmountLine label="You receive" amount={p.amountOut} token={p.tokenOut} />
            {p.details}
            <p className="text-xs text-ink-subtle">
              Amounts update with every block until you confirm. The minimum (or maximum) above is
              enforced on-chain.
            </p>
            <Button size="lg" onClick={p.onConfirm}>
              Confirm swap
            </Button>
          </>
        )}

        {tx.phase === "signing" && (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <OrbitLoader size={32} className="text-primary" label="Waiting for your wallet" />
            <p className="text-ink-muted">{tx.summary}</p>
            <p className="text-sm text-ink-subtle">
              Approve the transaction in your wallet to continue.
            </p>
          </div>
        )}

        {tx.phase === "pending" && (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <OrbitLoader size={32} className="text-secondary" label="Waiting for confirmation" />
            <p className="text-ink-muted">{tx.summary}</p>
            <p className="text-sm text-ink-subtle">Sent. Waiting for it to be mined…</p>
            <ExplorerLink chainId={p.chainId} hash={tx.hash} />
          </div>
        )}

        {tx.phase === "confirmed" && (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <span className="flex size-12 items-center justify-center rounded-full bg-primary-soft text-primary">
              <DrawnCheck size={26} />
            </span>
            <p>{tx.summary}</p>
            <ExplorerLink chainId={p.chainId} hash={tx.hash} />
            <Button className="mt-2 w-full" onClick={p.onClose}>
              Done
            </Button>
          </div>
        )}

        {tx.phase === "failed" && (
          <div className="flex flex-col gap-3">
            <p role="alert" className="shake rounded-xl bg-negative-soft p-3 text-sm text-negative">
              {tx.error ?? "The swap failed."}
            </p>
            <ExplorerLink chainId={p.chainId} hash={tx.hash} />
            <div className="flex gap-2">
              <Button variant="ghost" className="flex-1" onClick={p.onClose}>
                Close
              </Button>
              <Button className="flex-1" onClick={p.onRetry}>
                Try again
              </Button>
            </div>
          </div>
        )}

        {busy && (
          <p className="text-center text-xs text-ink-subtle">
            You can close this; the result will also appear in your recent activity.
          </p>
        )}
      </div>
    </Modal>
  );
}
