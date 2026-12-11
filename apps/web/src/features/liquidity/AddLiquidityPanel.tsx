import { useState } from "react";
import { useSearchParams } from "react-router";
import { formatUnits } from "viem";
import { useAccount, useConfig, useReadContract } from "wagmi";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Panel } from "@/components/ui/Panel";
import { TxStatusLine } from "@/components/ui/TxStatusLine";
import { ConnectModal } from "@/components/wallet/ConnectModal";
import { testTokenAbi } from "@/generated/abis";
import { useChainDeployment } from "@/hooks/useChainDeployment";
import { useChainStatus } from "@/hooks/useChainStatus";
import { usePairState } from "@/hooks/usePairState";
import { usePoolPrices } from "@/hooks/usePoolPrices";
import { useSwitchToChain } from "@/hooks/useSwitchToChain";
import { useTokenBalances } from "@/hooks/useTokenBalances";
import { useTokenList } from "@/hooks/useTokenList";
import { IDLE_TX, useTxRunner, type TxState } from "@/hooks/useTxRunner";
import { PREFERRED_DEPLOYED_CHAIN_ID } from "@/lib/deployedChains";
import { formatPercent, formatTokenAmount } from "@/lib/format";
import { sendAddLiquidity } from "@/lib/liquidity/actions";
import { getAddButtonState, type TxBusy } from "@/lib/liquidity/buttonState";
import { buildAddLiquidityCall } from "@/lib/liquidity/calls";
import {
  deriveOtherAmount,
  impliedPrice,
  isEmptyPool,
  lpMinted,
  MINIMUM_LIQUIDITY,
  shareAfterDeposit,
} from "@/lib/liquidity/math";
import { parseTokenParam, tokenParam } from "@/lib/liquidity/urlTokens";
import { formatAmountForInput, parseAmount, sanitizeAmountInput } from "@/lib/swap/amount";
import { sendApprove } from "@/lib/swap/execute";
import { minimumOut } from "@/lib/swap/slippage";
import { deadlineFromNow } from "@/lib/swap/swapCall";
import { isWrapPair, pathAddress, type SwapToken } from "@/lib/swap/tokens";
import { useSwapSettings } from "@/stores/swapSettingsStore";
import { defaultPair } from "@/features/swap/defaultPair";
import { TokenAmountField } from "@/features/swap/TokenAmountField";
import { TokenSelectModal } from "@/features/swap/TokenSelectModal";

type Side = "a" | "b";
const busyOf = (t: TxState): TxBusy =>
  t.phase === "signing" || t.phase === "pending" ? t.phase : "idle";

function fmtPrice(x: number): string {
  if (!Number.isFinite(x) || x === 0) return "0";
  return x >= 1000
    ? x.toLocaleString("en-US", { maximumFractionDigits: 2 })
    : x.toPrecision(6).replace(/\.?0+$/, "");
}

/** The pair lives in the URL (?a=USDC&b=USDT), so this page is shareable. */
export function AddLiquidityPanel() {
  const config = useConfig();
  const [params, setParams] = useSearchParams();
  const dep = useChainDeployment();
  const tokens = useTokenList();
  const prices = usePoolPrices();
  const { address, isConnected } = useAccount();
  const chainStatus = useChainStatus();
  const { switchTo } = useSwitchToChain();
  const slippageBps = useSwapSettings((s) => s.slippageBps);
  const deadlineMin = useSwapSettings((s) => s.deadlineMin);
  const runTx = useTxRunner(dep.chainId, address);

  const [defA, defB] = defaultPair(tokens);
  const tokenA = parseTokenParam(params.get("a"), tokens) ?? defA;
  const tokenB = parseTokenParam(params.get("b"), tokens) ?? defB;
  const weth = dep.isSupported ? dep.contracts.weth : undefined;
  const addrA = tokenA && weth ? pathAddress(tokenA, weth) : undefined;
  const addrB = tokenB && weth ? pathAddress(tokenB, weth) : undefined;
  const same = Boolean(tokenA && tokenB && tokenA.id === tokenB.id);
  const wrapPair = Boolean(tokenA && tokenB && weth && isWrapPair(tokenA, tokenB, weth));

  const [typed, setTyped] = useState<{ a: string; b: string; leader: Side }>({
    a: "",
    b: "",
    leader: "a",
  });
  const [selecting, setSelecting] = useState<Side | undefined>();
  const [ack, setAck] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [approveTx, setApproveTx] = useState<{ a: TxState; b: TxState }>({
    a: IDLE_TX,
    b: IDLE_TX,
  });
  const [addTx, setAddTx] = useState<TxState>(IDLE_TX);

  const pool = usePairState(
    same || wrapPair ? undefined : addrA,
    same || wrapPair ? undefined : addrB,
    address,
  );
  const state = pool.data;
  const empty = !state || !state.pair || isEmptyPool(state.reserveA, state.reserveB);
  const firstDeposit = Boolean(state) && empty;

  // Leader typed, follower derived from reserves (unless the pool is empty: then both are free).
  const leaderToken = typed.leader === "a" ? tokenA : tokenB;
  const leaderAmount = leaderToken
    ? parseAmount(typed[typed.leader], leaderToken.decimals)
    : undefined;
  let amountA: bigint | undefined;
  let amountB: bigint | undefined;
  if (empty) {
    amountA = tokenA ? parseAmount(typed.a, tokenA.decimals) : undefined;
    amountB = tokenB ? parseAmount(typed.b, tokenB.decimals) : undefined;
  } else if (state && leaderAmount !== undefined) {
    const derived =
      typed.leader === "a"
        ? deriveOtherAmount(leaderAmount, state.reserveA, state.reserveB)
        : deriveOtherAmount(leaderAmount, state.reserveB, state.reserveA);
    [amountA, amountB] = typed.leader === "a" ? [leaderAmount, derived] : [derived, leaderAmount];
  }
  const display = (side: Side, token: SwapToken | undefined, amount: bigint | undefined) =>
    empty || typed.leader === side
      ? typed[side]
      : amount !== undefined && token
        ? formatAmountForInput(amount, token.decimals)
        : "";

  const { balances } = useTokenBalances(tokens, address, dep.chainId);
  const balA = tokenA ? balances.get(tokenA.id) : undefined;
  const balB = tokenB ? balances.get(tokenB.id) : undefined;

  const allowanceArgs =
    address && dep.isSupported ? ([address, dep.contracts.router] as const) : undefined;
  const allowA = useReadContract({
    chainId: dep.chainId,
    address: tokenA?.kind === "erc20" ? tokenA.address : undefined,
    abi: testTokenAbi,
    functionName: "allowance",
    args: allowanceArgs,
    query: { enabled: Boolean(allowanceArgs && tokenA?.kind === "erc20") },
  });
  const allowB = useReadContract({
    chainId: dep.chainId,
    address: tokenB?.kind === "erc20" ? tokenB.address : undefined,
    abi: testTokenAbi,
    functionName: "allowance",
    args: allowanceArgs,
    query: { enabled: Boolean(allowanceArgs && tokenB?.kind === "erc20") },
  });
  const needsApprovalA =
    tokenA?.kind === "erc20" &&
    amountA !== undefined &&
    allowA.data !== undefined &&
    allowA.data < amountA;
  const needsApprovalB =
    tokenB?.kind === "erc20" &&
    amountB !== undefined &&
    allowB.data !== undefined &&
    allowB.data < amountB;

  const minted =
    state && amountA !== undefined && amountB !== undefined
      ? lpMinted({
          amountA,
          amountB,
          reserveA: state.reserveA,
          reserveB: state.reserveB,
          totalSupply: empty ? 0n : state.totalSupply,
        })
      : undefined;
  const share =
    minted !== undefined && state
      ? shareAfterDeposit({
          minted,
          userLp: state.userLp,
          totalSupply: empty ? 0n : state.totalSupply,
        })
      : undefined;
  const implied =
    firstDeposit && tokenA && tokenB && amountA !== undefined && amountB !== undefined
      ? impliedPrice(amountA, tokenA.decimals, amountB, tokenB.decimals)
      : undefined;
  const ratio =
    !empty && state && tokenA && tokenB
      ? impliedPrice(state.reserveA, tokenA.decimals, state.reserveB, tokenB.decimals)
      : undefined;

  function selectSide(t: SwapToken) {
    if (!selecting || !tokenA || !tokenB) return setSelecting(undefined);
    const q = new URLSearchParams(params);
    const other = selecting === "a" ? tokenB : tokenA;
    if (t.id === other.id) {
      q.set("a", tokenParam(tokenB, tokens));
      q.set("b", tokenParam(tokenA, tokens));
    } else {
      q.set(selecting, tokenParam(t, tokens));
      q.set(selecting === "a" ? "b" : "a", tokenParam(other, tokens));
    }
    setParams(q, { replace: true });
    setTyped({ a: "", b: "", leader: "a" });
    setAck(false);
    setSelecting(undefined);
  }

  function onType(side: Side, raw: string) {
    const token = side === "a" ? tokenA : tokenB;
    const clean = sanitizeAmountInput(raw, token?.decimals ?? 18);
    if (clean === null) return;
    setTyped((t) => ({ ...t, [side]: clean, leader: side }));
  }

  async function approve(side: Side) {
    const token = side === "a" ? tokenA : tokenB;
    const amount = side === "a" ? amountA : amountB;
    if (token?.kind !== "erc20" || amount === undefined || !address || !dep.isSupported) return;
    const { ok } = await runTx({
      kind: "approve",
      summary: `Approve ${formatTokenAmount(amount, token.decimals)} ${token.symbol}`,
      onState: (s) => setApproveTx((x) => ({ ...x, [side]: s })),
      send: () =>
        sendApprove(config, {
          chainId: dep.chainId,
          token: token.address,
          spender: dep.contracts.router,
          amount,
          kind: "exact",
          account: address,
        }),
    });
    if (ok) setApproveTx((x) => ({ ...x, [side]: IDLE_TX }));
  }

  async function add() {
    if (
      !tokenA ||
      !tokenB ||
      amountA === undefined ||
      amountB === undefined ||
      !address ||
      !dep.isSupported
    )
      return;
    const call = buildAddLiquidityCall({
      a: { address: tokenA.kind === "native" ? undefined : tokenA.address, amount: amountA },
      b: { address: tokenB.kind === "native" ? undefined : tokenB.address, amount: amountB },
      slippageBps,
      recipient: address,
      deadline: deadlineFromNow(deadlineMin),
    });
    const { ok } = await runTx({
      kind: "addLiquidity",
      summary: `Add ${formatTokenAmount(amountA, tokenA.decimals)} ${tokenA.symbol} + ${formatTokenAmount(amountB, tokenB.decimals)} ${tokenB.symbol}`,
      onState: setAddTx,
      send: () =>
        sendAddLiquidity(config, {
          chainId: dep.chainId,
          router: dep.contracts.router,
          account: address,
          call,
        }),
    });
    if (ok) {
      setTyped({ a: "", b: "", leader: "a" });
      setAck(false);
    }
  }

  const button = getAddButtonState({
    connected: isConnected,
    chain: chainStatus,
    symbolA: tokenA?.symbol,
    symbolB: tokenB?.symbol,
    sameToken: same,
    wrapPair,
    hasAmounts: amountA !== undefined && amountB !== undefined,
    poolLoading: pool.isLoading,
    insufficientA: balA !== undefined && amountA !== undefined && amountA > balA,
    insufficientB: balB !== undefined && amountB !== undefined && amountB > balB,
    firstDeposit,
    firstDepositAcknowledged: ack,
    tooSmall: minted === 0n,
    needsApprovalA,
    needsApprovalB,
    approvalA: busyOf(approveTx.a),
    approvalB: busyOf(approveTx.b),
    add: busyOf(addTx),
  });

  function onButton() {
    switch (button.action) {
      case "connect":
        return setConnectOpen(true);
      case "switchChain":
        if (PREFERRED_DEPLOYED_CHAIN_ID !== undefined) switchTo(PREFERRED_DEPLOYED_CHAIN_ID);
        return;
      case "selectToken":
        return setSelecting(tokenA ? "b" : "a");
      case "approveA":
        return void approve("a");
      case "approveB":
        return void approve("b");
      case "add":
        return void add();
      default:
        return;
    }
  }

  const value = (t: SwapToken | undefined, amt: bigint | undefined) => {
    const p = t ? prices.get(t.id) : undefined;
    return p !== undefined && t && amt !== undefined
      ? Number(formatUnits(amt, t.decimals)) * p
      : undefined;
  };
  const usd = [value(tokenA, amountA), value(tokenB, amountB)];
  const lastTx =
    addTx.phase !== "idle" ? addTx : approveTx.b.phase !== "idle" ? approveTx.b : approveTx.a;

  return (
    <Panel className="w-full">
      <h1 className="mb-4 font-display text-xl font-semibold tracking-wide">Add liquidity</h1>
      <div className="flex flex-col gap-2">
        <TokenAmountField
          label="Deposit"
          token={tokenA}
          value={display("a", tokenA, amountA)}
          onChange={(v) => onType("a", v)}
          onTokenClick={() => setSelecting("a")}
          balance={balA}
          onMax={
            balA !== undefined && tokenA?.kind === "erc20"
              ? () => onType("a", formatAmountForInput(balA, tokenA.decimals, tokenA.decimals))
              : undefined
          }
          follower={!empty && typed.leader === "b"}
          disabled={!dep.isSupported}
        />
        <div className="flex justify-center text-ink-subtle" aria-hidden="true">
          <span className="text-xl">+</span>
        </div>
        <TokenAmountField
          label="Deposit"
          token={tokenB}
          value={display("b", tokenB, amountB)}
          onChange={(v) => onType("b", v)}
          onTokenClick={() => setSelecting("b")}
          balance={balB}
          onMax={
            balB !== undefined && tokenB?.kind === "erc20"
              ? () => onType("b", formatAmountForInput(balB, tokenB.decimals, tokenB.decimals))
              : undefined
          }
          follower={!empty && typed.leader === "a"}
          disabled={!dep.isSupported}
        />
      </div>

      {firstDeposit && tokenA && tokenB && (
        <div className="mt-4 rounded-2xl border border-warning/40 bg-warning-soft p-4 text-sm text-warning">
          <p className="font-medium">
            {state?.pair ? "This pool is empty." : "This pool doesn't exist yet."} You're setting
            its starting price.
          </p>
          {implied ? (
            <p className="num mt-2 text-lg text-ink">
              1 {tokenA.symbol} = {fmtPrice(implied.bPerA)} {tokenB.symbol}
              <span className="block text-sm text-ink-muted">
                1 {tokenB.symbol} = {fmtPrice(implied.aPerB)} {tokenA.symbol}
              </span>
            </p>
          ) : (
            <p className="mt-2">Enter both amounts: their ratio becomes the price.</p>
          )}
          <p className="mt-2">
            If this ratio is off from the real price, arbitrage traders will buy the cheap side
            immediately and you lose the difference.{" "}
            {state?.pair ? "" : "Creating the pool also costs extra gas (~1.9M). "}
            {MINIMUM_LIQUIDITY.toString()} wei of LP is locked forever by the first deposit.
          </p>
          <label className="mt-3 flex items-start gap-2.5 text-ink">
            <input
              type="checkbox"
              checked={ack}
              onChange={(e) => setAck(e.target.checked)}
              className="mt-0.5 size-4 accent-[var(--color-warning)]"
            />
            I've checked this starting price.
          </label>
        </div>
      )}

      {state && tokenA && tokenB && (
        <dl className="mt-4 rounded-2xl border border-line bg-panel px-4 py-2 text-sm">
          {ratio && (
            <div className="flex justify-between gap-4 py-1.5">
              <dt className="text-ink-muted">Current pool ratio</dt>
              <dd className="num text-right">
                1 {tokenA.symbol} = {fmtPrice(ratio.bPerA)} {tokenB.symbol}
                <br />1 {tokenB.symbol} = {fmtPrice(ratio.aPerB)} {tokenA.symbol}
              </dd>
            </div>
          )}
          <div className="flex justify-between gap-4 py-1.5">
            <dt className="text-ink-muted">LP tokens received</dt>
            <dd className="num">{minted !== undefined ? formatTokenAmount(minted, 18) : "—"}</dd>
          </div>
          <div className="flex justify-between gap-4 py-1.5">
            <dt className="text-ink-muted">Your pool share after</dt>
            <dd className="num">{share !== undefined ? formatPercent(share) : "—"}</dd>
          </div>
          {usd[0] !== undefined && usd[1] !== undefined && (
            <div className="flex justify-between gap-4 py-1.5">
              <dt className="text-ink-muted">Deposit value (pool prices)</dt>
              <dd className="num">
                ≈ ${(usd[0] + usd[1]).toLocaleString("en-US", { maximumFractionDigits: 2 })}
              </dd>
            </div>
          )}
        </dl>
      )}

      {!empty && amountA !== undefined && amountB !== undefined && tokenA && tokenB && (
        <p className="mt-3 text-xs text-ink-muted">
          If the ratio moves before this is mined, the router uses all of one side and only the
          matching amount of the other, never less than your minimums (
          {formatTokenAmount(minimumOut(amountA, slippageBps), tokenA.decimals)} {tokenA.symbol},{" "}
          {formatTokenAmount(minimumOut(amountB, slippageBps), tokenB.decimals)} {tokenB.symbol}).
          Whatever isn't used comes back:{" "}
          {tokenA.kind === "native" || tokenB.kind === "native"
            ? "unused native currency is refunded in the same transaction, and unused tokens are never pulled from your wallet."
            : "unused tokens are simply never pulled from your wallet."}
        </p>
      )}

      {(needsApprovalA || needsApprovalB) && tokenA && tokenB && (
        <ol className="mt-4 flex flex-col gap-1 text-sm" aria-label="Steps">
          {[
            [tokenA, needsApprovalA, approveTx.a] as const,
            [tokenB, needsApprovalB, approveTx.b] as const,
          ].map(([t, needs, tx], i) =>
            t.kind === "erc20" ? (
              <li key={t.id} className="flex items-center gap-2">
                {needs ? (
                  <span className="flex size-5 items-center justify-center rounded-full border border-line-strong text-xs">
                    {i + 1}
                  </span>
                ) : (
                  <Icon name="check" size={18} className="text-positive" />
                )}
                <span className={needs ? "text-ink" : "text-ink-muted"}>
                  Approve {t.symbol}
                  {needs ? (busyOf(tx) !== "idle" ? " (in progress)" : "") : " (already approved)"}
                </span>
              </li>
            ) : null,
          )}
          <li className="flex items-center gap-2 text-ink-muted">
            <span className="flex size-5 items-center justify-center rounded-full border border-line text-xs">
              +
            </span>
            Add liquidity
          </li>
        </ol>
      )}

      <Button
        size="lg"
        className="mt-4 w-full"
        disabled={button.disabled}
        loading={button.loading}
        loadingLabel={button.label}
        onClick={onButton}
      >
        {button.label}
      </Button>
      <div className="mt-3">
        <TxStatusLine tx={lastTx} chainId={dep.chainId} />
      </div>

      <TokenSelectModal
        open={selecting !== undefined}
        onClose={() => setSelecting(undefined)}
        onSelect={selectSide}
        chainId={dep.chainId}
        tokens={tokens}
        balances={balances}
        prices={prices}
        selectedId={selecting === "a" ? tokenA?.id : tokenB?.id}
      />
      <ConnectModal open={connectOpen} onClose={() => setConnectOpen(false)} />
    </Panel>
  );
}
