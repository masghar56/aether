import { useCallback } from "react";
import { announce } from "@/stores/announcerStore";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { Address, Hash, TransactionReceipt } from "viem";
import { useConfig } from "wagmi";
import { explorerTxUrl } from "@/lib/chainMeta";
import { describeSwapError } from "@/lib/swap/errors";
import { waitForTx } from "@/lib/swap/execute";
import type { ActivityKind } from "@/lib/swap/history";
import { isUserRejection } from "@/lib/walletErrors";
import { useActivityStore } from "@/stores/activityStore";
import { toast, useToastStore } from "@/stores/toastStore";

export type TxPhase = "idle" | "signing" | "pending" | "confirmed" | "failed";

export interface TxState {
  readonly phase: TxPhase;
  readonly hash?: Hash;
  readonly error?: string;
  readonly summary?: string;
}

export const IDLE_TX: TxState = { phase: "idle" };

const NOUN: Record<ActivityKind, string> = {
  swap: "Swap",
  approve: "Approval",
  addLiquidity: "Add liquidity",
  removeLiquidity: "Remove liquidity",
  wrap: "Wrap",
  unwrap: "Unwrap",
  stake: "Stake",
  unstake: "Unstake",
  harvest: "Harvest",
  emergencyWithdraw: "Emergency withdraw",
  faucet: "Faucet claim",
};

/** After a confirmed tx every balance, allowance, reserve and position read is stale. */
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

/**
 * The shared transaction lifecycle: signing (wallet open) → pending (mined soon) → confirmed |
 * failed. Records the tx in the activity history, keeps one toast updated with an explorer
 * link, and invalidates chain reads on success. `send` must simulate before writing
 * (lib/tx.ts) so reverts come back decoded.
 */
export function useTxRunner(chainId: number, account: Address | undefined) {
  const config = useConfig();
  const queryClient = useQueryClient();
  const record = useActivityStore((s) => s.record);

  return useCallback(
    async (p: {
      kind: ActivityKind;
      summary: string;
      send: () => Promise<Hash>;
      onState: (s: TxState) => void;
    }): Promise<{ ok: boolean; hash?: Hash; receipt?: TransactionReceipt; rejected?: boolean }> => {
      const { kind, summary, onState } = p;
      if (!account) return { ok: false };
      onState({ phase: "signing", summary });
      announce(`Confirm in your wallet: ${summary}`);
      let hash: Hash;
      try {
        hash = await p.send();
      } catch (e) {
        const error = describeSwapError(e);
        onState({ phase: "failed", summary, error });
        const rejected = isUserRejection(e);
        if (rejected) announce(`${NOUN[kind]} not sent. ${error}`, { assertive: true });
        else toast.error(`${NOUN[kind]} not sent`, error);
        return { ok: false, rejected };
      }
      onState({ phase: "pending", summary, hash });
      const href = explorerTxUrl(chainId, hash);
      const link = href ? { href, label: "View on explorer" } : undefined;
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
        title: `${NOUN[kind]} submitted`,
        description: summary,
        link,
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
          title: ok ? `${NOUN[kind]} confirmed` : `${NOUN[kind]} failed on-chain`,
          ...(ok ? {} : { description: `${summary}. The transaction was mined but reverted.` }),
          durationMs: 6_000,
        });
        onState(
          ok
            ? { phase: "confirmed", summary, hash }
            : { phase: "failed", summary, hash, error: "The transaction was mined but reverted." },
        );
        if (ok) await invalidateChainReads(queryClient);
        return { ok, hash, receipt };
      } catch (e) {
        useToastStore.getState().update(toastId, {
          tone: "error",
          title: "Couldn't confirm the transaction",
          durationMs: 8_000,
        });
        onState({ phase: "failed", summary, hash, error: describeSwapError(e) });
        return { ok: false, hash };
      }
    },
    [account, chainId, config, queryClient, record],
  );
}
