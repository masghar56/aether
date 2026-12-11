import { useState } from "react";
import { useSearchParams } from "react-router";
import { useAccount, useConfig, useGasPrice } from "wagmi";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Panel } from "@/components/ui/Panel";
import { TxStatusLine } from "@/components/ui/TxStatusLine";
import { ConnectModal } from "@/components/wallet/ConnectModal";
import { useChainDeployment } from "@/hooks/useChainDeployment";
import { useChainStatus } from "@/hooks/useChainStatus";
import { useSwitchToChain } from "@/hooks/useSwitchToChain";
import { useTokenBalances } from "@/hooks/useTokenBalances";
import { useTokenList } from "@/hooks/useTokenList";
import { IDLE_TX, useTxRunner, type TxState } from "@/hooks/useTxRunner";
import { PREFERRED_DEPLOYED_CHAIN_ID } from "@/lib/deployedChains";
import { formatTokenAmount } from "@/lib/format";
import { formatAmountForInput, parseAmount, sanitizeAmountInput } from "@/lib/swap/amount";
import { maxNativeSpend } from "@/lib/swap/nativeMax";
import { sameAddress } from "@/lib/swap/tokens";
import { buildWrapCall } from "@/lib/wrap";
import { sendWrap } from "@/lib/wrapActions";
import { TokenAmountField } from "@/features/swap/TokenAmountField";

type Direction = "wrap" | "unwrap";

/** ETH ↔ WETH, 1:1, through WETH9's own deposit/withdraw. No router, no fee, no slippage. */
export function WrapPanel() {
  const config = useConfig();
  const [params, setParams] = useSearchParams();
  const dep = useChainDeployment();
  const tokens = useTokenList();
  const { address, isConnected } = useAccount();
  const chainStatus = useChainStatus();
  const { switchTo } = useSwitchToChain();
  const runTx = useTxRunner(dep.chainId, address);
  const { data: gasPrice } = useGasPrice({
    chainId: dep.chainId,
    query: { enabled: dep.isSupported },
  });
  const [tx, setTx] = useState<TxState>(IDLE_TX);
  const [connectOpen, setConnectOpen] = useState(false);
  const [reserveNote, setReserveNote] = useState<bigint | undefined>();

  const direction: Direction = params.get("dir") === "unwrap" ? "unwrap" : "wrap";
  const typed = params.get("amount") ?? "";
  const native = tokens.find((t) => t.kind === "native");
  const wrapped = dep.isSupported
    ? tokens.find((t) => t.kind === "erc20" && sameAddress(t.address, dep.contracts.weth))
    : undefined;
  const [from, to] = direction === "wrap" ? [native, wrapped] : [wrapped, native];
  const { balances } = useTokenBalances(tokens, address, dep.chainId);
  const fromBalance = from ? balances.get(from.id) : undefined;
  const amount = from ? parseAmount(typed, from.decimals) : undefined;
  const busy = tx.phase === "signing" || tx.phase === "pending";

  function setQuery(next: { dir?: Direction; amount?: string }) {
    const q = new URLSearchParams(params);
    if (next.dir) q.set("dir", next.dir);
    if (next.amount !== undefined) {
      if (next.amount) q.set("amount", next.amount);
      else q.delete("amount");
    }
    setParams(q, { replace: true });
  }

  async function submit() {
    if (!dep.isSupported || !address || amount === undefined || !from || !to) return;
    const summary = `${direction === "wrap" ? "Wrap" : "Unwrap"} ${formatTokenAmount(amount, from.decimals)} ${from.symbol} → ${to.symbol}`;
    const { ok } = await runTx({
      kind: direction,
      summary,
      onState: setTx,
      send: () =>
        sendWrap(config, {
          chainId: dep.chainId,
          weth: dep.contracts.weth,
          account: address,
          call: buildWrapCall(direction, amount),
        }),
    });
    if (ok) setQuery({ amount: "" });
  }

  let label: string;
  let onClick: (() => void) | undefined;
  if (busy) {
    label =
      tx.phase === "signing"
        ? "Confirm in your wallet…"
        : direction === "wrap"
          ? "Wrapping…"
          : "Unwrapping…";
  } else if (chainStatus.kind !== "ok") {
    label = chainStatus.targetName ? `Switch to ${chainStatus.targetName}` : "Unsupported network";
    const target = PREFERRED_DEPLOYED_CHAIN_ID;
    onClick = target !== undefined ? () => switchTo(target) : undefined;
  } else if (!typed) {
    label = "Enter an amount";
  } else if (amount === undefined) {
    label = "Enter a valid amount";
  } else if (!isConnected) {
    label = "Connect wallet";
    onClick = () => setConnectOpen(true);
  } else if (fromBalance !== undefined && amount > fromBalance) {
    label = `Insufficient ${from?.symbol ?? ""} balance`;
  } else {
    label =
      direction === "wrap"
        ? `Wrap ${from?.symbol} → ${to?.symbol}`
        : `Unwrap ${from?.symbol} → ${to?.symbol}`;
    onClick = () => void submit();
  }

  return (
    <Panel className="w-full">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="font-display text-xl font-semibold tracking-wide">Wrap / Unwrap</h1>
        <div
          role="group"
          aria-label="Direction"
          className="flex rounded-xl border border-line p-0.5 text-sm"
        >
          {(["wrap", "unwrap"] as const).map((dir) => (
            <button
              key={dir}
              type="button"
              aria-pressed={direction === dir}
              onClick={() => {
                setReserveNote(undefined);
                setQuery({ dir, amount: "" });
              }}
              className={
                direction === dir
                  ? "rounded-lg bg-primary-soft px-3 py-1 text-primary"
                  : "px-3 py-1 text-ink-muted hover:text-ink"
              }
            >
              {dir === "wrap" ? "Wrap" : "Unwrap"}
            </button>
          ))}
        </div>
      </div>
      <p className="mb-4 text-sm text-ink-muted">
        {native?.symbol ?? "ETH"} and {wrapped?.symbol ?? "WETH"} are the same value, 1:1. Wrapping
        just turns the native currency into an ERC20 so the router can trade it. No fee beyond gas.
      </p>
      <div className="flex flex-col gap-2">
        <TokenAmountField
          label="Amount"
          token={from}
          value={typed}
          onChange={(v) => {
            const clean = sanitizeAmountInput(v, from?.decimals ?? 18);
            if (clean === null) return;
            setReserveNote(undefined);
            setQuery({ amount: clean });
          }}
          onTokenClick={() =>
            setQuery({ dir: direction === "wrap" ? "unwrap" : "wrap", amount: "" })
          }
          balance={fromBalance}
          onMax={() => {
            if (!from || fromBalance === undefined) return;
            if (from.kind === "native") {
              const { amount: max, reserve } = maxNativeSpend(fromBalance, gasPrice);
              setReserveNote(reserve);
              setQuery({ amount: formatAmountForInput(max, from.decimals, from.decimals) });
            } else {
              setQuery({ amount: formatAmountForInput(fromBalance, from.decimals, from.decimals) });
            }
          }}
          disabled={!dep.isSupported}
          note={
            reserveNote !== undefined && from?.kind === "native"
              ? `Leaves ${formatTokenAmount(reserveNote, 18)} ${from.symbol} for gas`
              : undefined
          }
        />
        <div className="flex items-center justify-center text-ink-subtle">
          <Icon name="swap" className="rotate-90" />
        </div>
        <p className="rounded-2xl border border-line bg-bg-raised/50 p-4 text-sm text-ink-muted">
          You receive{" "}
          <span className="num text-ink">
            {amount !== undefined && from ? formatTokenAmount(amount, from.decimals) : "0"}
          </span>{" "}
          {to?.symbol}
        </p>
        <Button
          size="lg"
          className="mt-2 w-full"
          disabled={!onClick || busy}
          loading={busy}
          loadingLabel={label}
          onClick={onClick}
        >
          {label}
        </Button>
        <TxStatusLine tx={tx} chainId={dep.chainId} />
      </div>
      <ConnectModal open={connectOpen} onClose={() => setConnectOpen(false)} />
    </Panel>
  );
}
