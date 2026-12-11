import { useCallback, useState } from "react";
import type { Address } from "viem";
import { useConfig } from "wagmi";
import { IDLE_TX, useTxRunner, type TxState } from "@/hooks/useTxRunner";
import { sendApprove, sendSwap, type ApprovalKind } from "@/lib/swap/execute";
import type { SwapCall } from "@/lib/swap/swapCall";

export type { TxPhase, TxState } from "@/hooks/useTxRunner";
export { invalidateChainReads } from "@/hooks/useTxRunner";

/** Approve + swap on top of the shared tx lifecycle (hooks/useTxRunner). */
export function useSwapExecution(chainId: number, account: Address | undefined) {
  const config = useConfig();
  const runTx = useTxRunner(chainId, account);
  const [approval, setApproval] = useState<TxState>(IDLE_TX);
  const [swapTx, setSwapTx] = useState<TxState>(IDLE_TX);

  const approve = useCallback(
    async (p: {
      token: Address;
      spender: Address;
      amount: bigint;
      kind: ApprovalKind;
      summary: string;
    }) => {
      const { ok } = await runTx({
        kind: "approve",
        summary: p.summary,
        onState: setApproval,
        send: () => {
          if (!account) throw new Error("not connected");
          return sendApprove(config, { chainId, account, ...p });
        },
      });
      // Approval only gates the button; once it's done the button moves on to the swap.
      if (ok) setApproval(IDLE_TX);
      return ok;
    },
    [account, chainId, config, runTx],
  );

  const swap = useCallback(
    async (p: { router: Address; call: SwapCall; summary: string }) => {
      const { ok } = await runTx({
        kind: "swap",
        summary: p.summary,
        onState: setSwapTx,
        send: () => {
          if (!account) throw new Error("not connected");
          return sendSwap(config, { chainId, account, router: p.router, call: p.call });
        },
      });
      return ok;
    },
    [account, chainId, config, runTx],
  );

  return {
    approval,
    swapTx,
    approve,
    swap,
    resetSwap: useCallback(() => setSwapTx(IDLE_TX), []),
    resetApproval: useCallback(() => setApproval(IDLE_TX), []),
  };
}
