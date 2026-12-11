import { useCallback, useState } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { Address, Hash } from "viem";
import { useConfig } from "wagmi";
import { explorerTxUrl } from "@/lib/chainMeta";
import { describeSwapError } from "@/lib/swap/errors";
import { sendApprove, sendSwap, waitForTx, type ApprovalKind } from "@/lib/swap/execute";
import type { SwapCall } from "@/lib/swap/swapCall";
import { useActivityStore } from "@/stores/activityStore";
import { toast, useToastStore } from "@/stores/toastStore";
import { isUserRejection } from "@/lib/walletErrors";

export type TxPhase = "idle" | "signing" | "pending" | "confirmed" | "failed";

export interface TxState {
  readonly phase: TxPhase;
  readonly hash?: Hash;
  readonly error?: string;
  readonly summary?: string;
}

const IDLE: TxState = { phase: "idle" };

/** After a confirmed tx: every balance, allowance and reserve read is stale. */
export function invalidateChainReads(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({
    predicate: (q) => {
      const head = q.queryKey[0];
      return (
        head === "balance" ||
        head === "readContract" ||
        head === "readContracts" ||
        (head === "aether" && q.queryKey[1] !== "swapGas")
      );
    },
  });
}

function txLink(chainId: number, hash: Hash) {
  const href = explorerTxUrl(chainId, hash);
  return href ? { href, label: "View on explorer" } : undefined;
}

/**
 * Approve + swap with a full lifecycle: signing (wallet open) → pending (mined soon) →
 * confirmed | failed. Each step is recorded in the activity history and toasted; on success the
 * chain reads are invalidated so balances and allowances refresh.
 */
export function useSwapExecution(chainId: number, account: Address | undefined) {
  const config = useConfig();
  const queryClient = useQueryClient();
  const record = useActivityStore((s) => s.record);
  const [approval, setApproval] = useState<TxState>(IDLE);
  const [swapTx, setSwapTx] = useState<TxState>(IDLE);

  const run = useCallback(
    async (
      kind: "approve" | "swap",
      summary: string,
      send: () => Promise<Hash>,
      setState: (s: TxState) => void,
    ): Promise<boolean> => {
      if (!account) return false;
      setState({ phase: "signing", summary });
      let hash: Hash;
      try {
        hash = await send();
      } catch (e) {
        const error = describeSwapError(e);
        setState({ phase: "failed", summary, error });
        if (!isUserRejection(e))
          toast.error(kind === "swap" ? "Swap not sent" : "Approval not sent", error);
        return false;
      }
      setState({ phase: "pending", summary, hash });
      record(chainId, account, {
        hash,
        chainId,
        kind,
        summary,
        status: "pending",
        createdAt: Date.now(),
      });
      const toastId = useToastStore.getState().push({
        tone: "info",
        title: kind === "swap" ? "Swap submitted" : "Approval submitted",
        description: summary,
        link: txLink(chainId, hash),
        durationMs: null,
      });
      try {
        const receipt = await waitForTx(config, { chainId, hash });
        const ok = receipt.status === "success";
        record(chainId, account, {
          hash,
          chainId,
          kind,
          summary,
          status: ok ? "confirmed" : "failed",
          createdAt: Date.now(),
        });
        useToastStore.getState().update(toastId, {
          tone: ok ? "success" : "error",
          title: ok
            ? kind === "swap"
              ? "Swap confirmed"
              : "Approval confirmed"
            : kind === "swap"
              ? "Swap failed on-chain"
              : "Approval failed on-chain",
          durationMs: 6_000,
        });
        setState(
          ok
            ? { phase: "confirmed", summary, hash }
            : { phase: "failed", summary, hash, error: "The transaction was mined but reverted." },
        );
        if (ok) await invalidateChainReads(queryClient);
        return ok;
      } catch (e) {
        const error = describeSwapError(e);
        useToastStore.getState().update(toastId, {
          tone: "error",
          title: "Couldn't confirm the transaction",
          durationMs: 8_000,
        });
        setState({ phase: "failed", summary, hash, error });
        return false;
      }
    },
    [account, chainId, config, queryClient, record],
  );

  const approve = useCallback(
    (p: {
      token: Address;
      spender: Address;
      amount: bigint;
      kind: ApprovalKind;
      summary: string;
    }) =>
      run(
        "approve",
        p.summary,
        () => {
          if (!account) throw new Error("not connected");
          return sendApprove(config, { chainId, account, ...p });
        },
        setApproval,
      ).then((ok) => {
        // Approval only gates the button; once it's done the button moves on to the swap.
        if (ok) setApproval(IDLE);
        return ok;
      }),
    [account, chainId, config, run],
  );

  const swap = useCallback(
    (p: { router: Address; call: SwapCall; summary: string }) =>
      run(
        "swap",
        p.summary,
        () => {
          if (!account) throw new Error("not connected");
          return sendSwap(config, { chainId, account, router: p.router, call: p.call });
        },
        setSwapTx,
      ),
    [account, chainId, config, run],
  );

  return {
    approval,
    swapTx,
    approve,
    swap,
    resetSwap: useCallback(() => setSwapTx(IDLE), []),
    resetApproval: useCallback(() => setApproval(IDLE), []),
  };
}
