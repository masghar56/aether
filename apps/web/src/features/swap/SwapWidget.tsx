import { useMemo, useRef, useState } from "react";
import { animate, m } from "framer-motion";
import { useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useAccount, useConfig, useGasPrice, useReadContract } from "wagmi";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Panel } from "@/components/ui/Panel";
import { SettingsButton } from "@/components/layout/SettingsButton";
import { ConnectModal } from "@/components/wallet/ConnectModal";
import { testTokenAbi } from "@/generated/abis";
import { useChainDeployment } from "@/hooks/useChainDeployment";
import { useChainStatus } from "@/hooks/useChainStatus";
import { useMotionLevel } from "@/hooks/useMotionPrefs";
import { usePoolPrices } from "@/hooks/usePoolPrices";
import { useSwapQuote } from "@/hooks/useSwapQuote";
import { useSwitchToChain } from "@/hooks/useSwitchToChain";
import { useTokenBalances } from "@/hooks/useTokenBalances";
import { useTokenList } from "@/hooks/useTokenList";
import { getChainMeta } from "@/lib/chainMeta";
import { cn } from "@/lib/cn";
import { PREFERRED_DEPLOYED_CHAIN_ID } from "@/lib/deployedChains";
import { formatTokenAmount } from "@/lib/format";
import { formatAmountForInput, parseAmount, sanitizeAmountInput } from "@/lib/swap/amount";
import { getSwapButtonState } from "@/lib/swap/buttonState";
import { estimateSwapGas, heuristicSwapGas, type ApprovalKind } from "@/lib/swap/execute";
import { impactTier } from "@/lib/swap/math";
import { maxNativeSpend } from "@/lib/swap/nativeMax";
import type { TradeMode } from "@/lib/swap/routing";
import { validateSlippage } from "@/lib/swap/slippage";
import { buildSwapCall, deadlineFromNow, spendAmount } from "@/lib/swap/swapCall";
import { isWrapPair, sameAddress, type SwapToken } from "@/lib/swap/tokens";
import { useSwapSettings } from "@/stores/swapSettingsStore";
import { defaultPair } from "./defaultPair";
import { PriceImpactNotice } from "./PriceImpactNotice";
import { ReviewSwapModal } from "./ReviewSwapModal";
import { SwapDetails, type GasEstimate } from "./SwapDetails";
import { TokenAmountField } from "./TokenAmountField";
import { TokenSelectModal } from "./TokenSelectModal";
import { useSwapExecution } from "./useSwapExecution";

type Side = "in" | "out";

/** Mounted per chain (keyed by chainId in SwapPage), so a chain change starts from defaults. */
export function SwapWidget() {
  const config = useConfig();
  const dep = useChainDeployment();
  const tokens = useTokenList();
  const prices = usePoolPrices();
  const { address, isConnected } = useAccount();
  const chainStatus = useChainStatus();
  const navigate = useNavigate();
  const { switchTo } = useSwitchToChain();
  const settings = useSwapSettings();
  const { data: gasPrice } = useGasPrice({
    chainId: dep.chainId,
    query: { enabled: dep.isSupported },
  });

  // ── form state ─────────────────────────────────────────
  const [ids, setIds] = useState<[string | undefined, string | undefined]>(() => {
    const [a, b] = defaultPair(tokens);
    return [a?.id, b?.id];
  });
  const tokenIn = tokens.find((t) => t.id === ids[0]);
  const tokenOut = tokens.find((t) => t.id === ids[1]);
  const [mode, setMode] = useState<TradeMode>("exactIn");
  const [typed, setTyped] = useState("");
  const [maxReserve, setMaxReserve] = useState<bigint | undefined>();
  // Reverse animation: the button turns 180° per flip; the two fields trade places (transform).
  const [flips, setFlips] = useState(0);
  const payRef = useRef<HTMLDivElement>(null);
  const receiveRef = useRef<HTMLDivElement>(null);
  const motionLevel = useMotionLevel();
  const [selecting, setSelecting] = useState<Side | undefined>();
  const [acceptedKey, setAcceptedKey] = useState<string | undefined>();
  const [approvalKind, setApprovalKind] = useState<ApprovalKind>("exact");
  const [reviewOpen, setReviewOpen] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);

  const typedToken = mode === "exactIn" ? tokenIn : tokenOut;
  const amount = typedToken ? parseAmount(typed, typedToken.decimals) : undefined;
  const tradeKey = `${ids[0]}|${ids[1]}|${mode}|${typed}`;

  // ── data ───────────────────────────────────────────────
  const { balances } = useTokenBalances(tokens, address, dep.chainId);
  const quoteRes = useSwapQuote({ tokenIn, tokenOut, mode, amount });
  const quote = quoteRes.quote;
  const weth = dep.isSupported ? dep.contracts.weth : undefined;
  const wrapPair = Boolean(tokenIn && tokenOut && weth && isWrapPair(tokenIn, tokenOut, weth));

  const slippageCheck =
    settings.customSlippage === "" ? undefined : validateSlippage(settings.customSlippage);
  const slippageValid = !slippageCheck || slippageCheck.ok;
  const slippageBps = settings.slippageBps;

  const spend = quote
    ? spendAmount({ mode, amountIn: quote.amountIn, slippageBps })
    : mode === "exactIn"
      ? amount
      : undefined;
  const balanceIn = tokenIn ? balances.get(tokenIn.id) : undefined;
  const insufficientBalance =
    isConnected && spend !== undefined && balanceIn !== undefined && spend > balanceIn;

  const allowance = useReadContract({
    chainId: dep.chainId,
    address: tokenIn?.kind === "erc20" ? tokenIn.address : undefined,
    abi: testTokenAbi,
    functionName: "allowance",
    args: address && dep.isSupported ? [address, dep.contracts.router] : undefined,
    query: { enabled: Boolean(address && dep.isSupported && tokenIn?.kind === "erc20") },
  });
  const needsApproval =
    tokenIn?.kind === "erc20" &&
    spend !== undefined &&
    allowance.data !== undefined &&
    allowance.data < spend;

  const exec = useSwapExecution(dep.chainId, address);
  const tier = quote ? impactTier(quote.priceImpactPct) : undefined;
  const impactAccepted = acceptedKey === tradeKey;

  function buildCall() {
    if (!quote || !address || !tokenIn || !tokenOut) return undefined;
    return buildSwapCall({
      mode: quote.mode,
      path: quote.path,
      nativeIn: tokenIn.kind === "native",
      nativeOut: tokenOut.kind === "native",
      amountIn: quote.amountIn,
      amountOut: quote.amountOut,
      slippageBps,
      recipient: address,
      deadline: deadlineFromNow(settings.deadlineMin),
    });
  }

  // Gas: simulate-based estimate once the swap could actually run, else a per-hop heuristic.
  const canEstimate = Boolean(
    quote && address && !needsApproval && !insufficientBalance && dep.isSupported,
  );
  const gasQuery = useQuery({
    queryKey: [
      "aether",
      "swapGas",
      dep.chainId,
      address,
      quote?.path.join(),
      quote?.amountIn.toString(),
      mode,
    ],
    queryFn: () => {
      const call = buildCall();
      if (!call || !address || !dep.isSupported) throw new Error("not ready");
      return estimateSwapGas(config, {
        chainId: dep.chainId,
        router: dep.contracts.router,
        call,
        account: address,
      });
    },
    enabled: canEstimate,
    retry: false,
    staleTime: 30_000,
  });
  const nativeSymbol = getChainMeta(dep.chainId)?.nativeCurrency.symbol ?? "ETH";
  const gas: GasEstimate | undefined =
    quote && gasPrice !== undefined
      ? gasQuery.data !== undefined
        ? { cost: gasQuery.data * gasPrice, symbol: nativeSymbol, rough: false }
        : {
            cost: heuristicSwapGas(quote.hops.length) * gasPrice,
            symbol: nativeSymbol,
            rough: true,
          }
      : undefined;

  const symbolOf = useMemo(() => {
    const map = new Map<string, string>();
    if (dep.isSupported) for (const t of dep.tokens) map.set(t.address.toLowerCase(), t.symbol);
    for (const t of tokens) if (t.kind === "erc20") map.set(t.id, t.symbol);
    return (a: string) => map.get(a.toLowerCase()) ?? `${a.slice(0, 6)}…`;
  }, [dep, tokens]);
  const wrappedSymbol =
    quote && weth && quote.path.some((a) => sameAddress(a, weth)) ? symbolOf(weth) : undefined;

  // ── displayed values ───────────────────────────────────
  const inValue =
    mode === "exactIn"
      ? typed
      : quote && tokenIn
        ? formatAmountForInput(quote.amountIn, tokenIn.decimals)
        : "";
  const outValue =
    mode === "exactOut"
      ? typed
      : quote && tokenOut
        ? formatAmountForInput(quote.amountOut, tokenOut.decimals)
        : "";
  const computing = quoteRes.status === "loading";

  // ── handlers ───────────────────────────────────────────
  function onAmount(side: Side, raw: string) {
    const token = side === "in" ? tokenIn : tokenOut;
    const clean = sanitizeAmountInput(raw, token?.decimals ?? 18);
    if (clean === null) return;
    setMode(side === "in" ? "exactIn" : "exactOut");
    setTyped(clean);
    setMaxReserve(undefined);
    exec.resetSwap();
  }

  function flip() {
    const top = payRef.current;
    const bottom = receiveRef.current;
    if (top && bottom && motionLevel !== "none") {
      // Same DOM nodes, swapped content: each starts where the other was and springs home.
      const d = bottom.offsetTop - top.offsetTop;
      const spring = { type: "spring", stiffness: 520, damping: 40, mass: 0.8 } as const;
      void animate(top, { y: [d, 0] }, spring);
      void animate(bottom, { y: [-d, 0] }, spring);
    }
    setFlips((n) => n + 1);
    setIds(([a, b]) => [b, a]);
    setMode((m) => (m === "exactIn" ? "exactOut" : "exactIn"));
    setMaxReserve(undefined);
  }

  function selectToken(t: SwapToken) {
    if (!selecting) return;
    const other = selecting === "in" ? ids[1] : ids[0];
    if (t.id === other) flip();
    else setIds(([a, b]) => (selecting === "in" ? [t.id, b] : [a, t.id]));
    setSelecting(undefined);
  }

  function onMax() {
    if (!tokenIn || balanceIn === undefined) return;
    if (tokenIn.kind === "native") {
      const { amount: max, reserve } = maxNativeSpend(balanceIn, gasPrice);
      setTyped(formatAmountForInput(max, tokenIn.decimals, tokenIn.decimals));
      setMaxReserve(reserve);
    } else {
      setTyped(formatAmountForInput(balanceIn, tokenIn.decimals, tokenIn.decimals));
      setMaxReserve(undefined);
    }
    setMode("exactIn");
  }

  async function doSwap() {
    const call = buildCall();
    if (!call || !quote || !tokenIn || !tokenOut || !dep.isSupported) return;
    const summary = `Swap ${formatTokenAmount(quote.amountIn, tokenIn.decimals)} ${tokenIn.symbol} for ${formatTokenAmount(quote.amountOut, tokenOut.decimals)} ${tokenOut.symbol}`;
    setReviewOpen(true);
    const ok = await exec.swap({ router: dep.contracts.router, call, summary });
    if (ok) {
      setTyped("");
      setMaxReserve(undefined);
    }
  }

  function doApprove() {
    if (tokenIn?.kind !== "erc20" || spend === undefined || !dep.isSupported) return;
    void exec.approve({
      token: tokenIn.address,
      spender: dep.contracts.router,
      amount: spend,
      kind: approvalKind,
      summary: `Approve ${approvalKind === "unlimited" ? "unlimited" : formatTokenAmount(spend, tokenIn.decimals)} ${tokenIn.symbol}`,
    });
  }

  const button = getSwapButtonState({
    connected: isConnected,
    chain: chainStatus,
    tokenInSymbol: tokenIn?.symbol,
    tokenOutSymbol: tokenOut?.symbol,
    isWrapPair: wrapPair,
    hasAmount: typed !== "",
    amountValid: amount !== undefined,
    quote: quoteRes.status,
    insufficientBalance,
    slippageValid,
    impactTier: tier,
    impactAccepted,
    expertMode: settings.expertMode,
    needsApproval,
    approval:
      exec.approval.phase === "signing" || exec.approval.phase === "pending"
        ? exec.approval.phase
        : "idle",
    swap:
      exec.swapTx.phase === "signing" || exec.swapTx.phase === "pending"
        ? exec.swapTx.phase
        : "idle",
  });

  function onButton() {
    switch (button.action) {
      case "connect":
        return setConnectOpen(true);
      case "switchChain":
        if (PREFERRED_DEPLOYED_CHAIN_ID !== undefined) switchTo(PREFERRED_DEPLOYED_CHAIN_ID);
        return;
      case "selectToken":
        return setSelecting(tokenIn ? "out" : "in");
      case "retryQuote":
        return quoteRes.retry();
      case "approve":
        return doApprove();
      case "review":
        exec.resetSwap();
        return setReviewOpen(true);
      case "swap":
        return void doSwap();
      case "wrap": {
        const dir = tokenIn?.kind === "native" ? "wrap" : "unwrap";
        const q = new URLSearchParams({ dir });
        if (mode === "exactIn" && typed) q.set("amount", typed);
        return void navigate(`/wrap?${q.toString()}`);
      }
      case "none":
        return;
    }
  }

  const disabledFields = !dep.isSupported;
  const details =
    quote && tokenIn && tokenOut ? (
      <SwapDetails
        quote={quote}
        tokenIn={tokenIn}
        tokenOut={tokenOut}
        slippageBps={slippageBps}
        symbolOf={symbolOf}
        gas={gas}
      />
    ) : null;

  return (
    <Panel className="w-full">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="font-display text-xl font-semibold tracking-wide">Swap</h1>
        <div className="flex items-center gap-1 text-xs text-ink-muted">
          <span className="num">{(slippageBps / 100).toFixed(2)}% slippage</span>
          <SettingsButton />
        </div>
      </div>

      <div className="relative flex flex-col gap-1.5">
        <div ref={payRef}>
          <TokenAmountField
            label="You pay"
            derived={mode === "exactOut"}
            token={tokenIn}
            value={inValue}
            onChange={(v) => onAmount("in", v)}
            onTokenClick={() => setSelecting("in")}
            balance={balanceIn}
            onMax={onMax}
            computing={computing && mode === "exactOut"}
            disabled={disabledFields}
            note={
              maxReserve !== undefined && tokenIn?.kind === "native"
                ? `Leaves ${formatTokenAmount(maxReserve, 18)} ${tokenIn.symbol} for gas`
                : undefined
            }
          />
        </div>
        <button
          type="button"
          aria-label="Swap direction"
          onClick={flip}
          disabled={disabledFields}
          className="press absolute top-1/2 left-1/2 z-10 -mt-5 -ml-5 flex size-10 items-center justify-center rounded-xl border border-line bg-bg-raised text-ink-muted hover:border-primary/50 hover:text-primary"
        >
          <m.span
            className="flex"
            animate={{ rotate: flips * 180 }}
            transition={{ type: "spring", stiffness: 420, damping: 24 }}
          >
            <Icon name="swap" className="rotate-90" />
          </m.span>
        </button>
        <div ref={receiveRef}>
          <TokenAmountField
            label="You receive"
            derived={mode === "exactIn"}
            token={tokenOut}
            value={outValue}
            onChange={(v) => onAmount("out", v)}
            onTokenClick={() => setSelecting("out")}
            balance={tokenOut ? balances.get(tokenOut.id) : undefined}
            computing={computing && mode === "exactIn"}
            disabled={disabledFields}
          />
        </div>
      </div>

      <div className="mt-4 flex flex-col gap-3">
        {details}
        {quote && tier && (
          <PriceImpactNotice
            tier={tier}
            pct={quote.priceImpactPct}
            expertMode={settings.expertMode}
            wrappedSymbol={wrappedSymbol}
            accepted={impactAccepted}
            onAcceptedChange={(v) => setAcceptedKey(v ? tradeKey : undefined)}
          />
        )}
        {button.action === "approve" && tokenIn && (
          <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <legend className="sr-only">Approval amount</legend>
            {(["exact", "unlimited"] as const).map((k) => (
              <label key={k} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="approval-kind"
                  checked={approvalKind === k}
                  onChange={() => setApprovalKind(k)}
                  className="accent-[var(--color-primary)]"
                />
                {k === "exact" ? "Approve this amount only" : "Approve unlimited"}
              </label>
            ))}
          </fieldset>
        )}
        <Button
          size="lg"
          variant={
            button.tone === "danger" ? "danger" : button.tone === "ghost" ? "ghost" : "primary"
          }
          className={cn("w-full", button.action === "none" && !button.loading && "opacity-70")}
          disabled={button.disabled}
          loading={button.loading}
          loadingLabel={button.label}
          onClick={onButton}
        >
          {button.label}
        </Button>
        {exec.approval.phase === "failed" && (
          <p role="alert" className="text-sm text-negative">
            {exec.approval.error}
          </p>
        )}
      </div>

      <TokenSelectModal
        open={selecting !== undefined}
        onClose={() => setSelecting(undefined)}
        onSelect={selectToken}
        chainId={dep.chainId}
        tokens={tokens}
        balances={balances}
        prices={prices}
        selectedId={selecting === "in" ? ids[0] : ids[1]}
      />
      <ConnectModal open={connectOpen} onClose={() => setConnectOpen(false)} />
      {tokenIn && tokenOut && (quote || exec.swapTx.phase !== "idle") && (
        <ReviewSwapModal
          open={reviewOpen}
          // Back to "You pay" once a swap is done: the review button is disabled by then.
          returnFocus={() =>
            exec.swapTx.phase === "idle" ? null : (payRef.current?.querySelector("input") ?? null)
          }
          onClose={() => {
            setReviewOpen(false);
            if (exec.swapTx.phase === "confirmed" || exec.swapTx.phase === "failed")
              exec.resetSwap();
          }}
          chainId={dep.chainId}
          tx={exec.swapTx}
          tokenIn={tokenIn}
          tokenOut={tokenOut}
          amountIn={quote?.amountIn ?? 0n}
          amountOut={quote?.amountOut ?? 0n}
          details={details}
          onConfirm={() => void doSwap()}
          onRetry={() => {
            exec.resetSwap();
            if (settings.expertMode) void doSwap();
          }}
        />
      )}
    </Panel>
  );
}
