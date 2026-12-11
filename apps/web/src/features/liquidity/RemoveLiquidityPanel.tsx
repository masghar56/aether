import { useId, useState } from "react";
import { Link } from "react-router";
import { useAccount, useConfig, useReadContract } from "wagmi";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { TokenIcon } from "@/components/ui/TokenIcon";
import { TxStatusLine } from "@/components/ui/TxStatusLine";
import { ConnectModal } from "@/components/wallet/ConnectModal";
import { aetherPairAbi, masterFarmAbi } from "@/generated/abis";
import type { Deployment } from "@/generated";
import { useChainDeployment } from "@/hooks/useChainDeployment";
import { useChainStatus } from "@/hooks/useChainStatus";
import { usePairState } from "@/hooks/usePairState";
import { useSwitchToChain } from "@/hooks/useSwitchToChain";
import { useTokenList } from "@/hooks/useTokenList";
import { IDLE_TX, useTxRunner, type TxState } from "@/hooks/useTxRunner";
import { getChainMeta } from "@/lib/chainMeta";
import { cn } from "@/lib/cn";
import { PREFERRED_DEPLOYED_CHAIN_ID } from "@/lib/deployedChains";
import { formatTokenAmount } from "@/lib/format";
import { sendRemoveLiquidity, signLpPermit } from "@/lib/liquidity/actions";
import { getRemoveButtonState, type TxBusy } from "@/lib/liquidity/buttonState";
import { buildRemoveLiquidityCall, type PermitSig } from "@/lib/liquidity/calls";
import { liquidityForPercent, MINIMUM_LIQUIDITY, removalAmounts } from "@/lib/liquidity/math";
import { describeSwapError } from "@/lib/swap/errors";
import { sendApprove } from "@/lib/swap/execute";
import { minimumOut } from "@/lib/swap/slippage";
import { deadlineFromNow } from "@/lib/swap/swapCall";
import { sameAddress } from "@/lib/swap/tokens";
import { isUserRejection } from "@/lib/walletErrors";
import { useSwapSettings } from "@/stores/swapSettingsStore";

const busyOf = (t: TxState): TxBusy =>
  t.phase === "signing" || t.phase === "pending" ? t.phase : "idle";
const CHIPS = [25, 50, 75] as const;

type DeployedPair = Deployment["pairs"][number];

export function RemoveLiquidityPanel({ pair }: { pair: DeployedPair }) {
  const config = useConfig();
  const dep = useChainDeployment();
  const tokens = useTokenList();
  const { address, isConnected } = useAccount();
  const chainStatus = useChainStatus();
  const { switchTo } = useSwitchToChain();
  const runTx = useTxRunner(dep.chainId, address);
  const slippageBps = useSwapSettings((s) => s.slippageBps);
  const deadlineMin = useSwapSettings((s) => s.deadlineMin);
  const sliderId = useId();

  const [pct, setPct] = useState(0);
  const [isMax, setIsMax] = useState(false);
  const [receiveNative, setReceiveNative] = useState(false);
  const [signing, setSigning] = useState(false);
  const [fallbackReason, setFallbackReason] = useState<string | undefined>();
  const [approveTx, setApproveTx] = useState<TxState>(IDLE_TX);
  const [removeTx, setRemoveTx] = useState<TxState>(IDLE_TX);
  const [connectOpen, setConnectOpen] = useState(false);

  const weth = dep.isSupported ? dep.contracts.weth : undefined;
  const tokA = tokens.find((t) => t.kind === "erc20" && sameAddress(t.address, pair.token0));
  const tokB = tokens.find((t) => t.kind === "erc20" && sameAddress(t.address, pair.token1));
  const hasWeth = Boolean(
    weth && (sameAddress(pair.token0, weth) || sameAddress(pair.token1, weth)),
  );
  const nativeSymbol = getChainMeta(dep.chainId)?.nativeCurrency.symbol ?? "ETH";
  const shown = (t: typeof tokA) =>
    receiveNative && t?.kind === "erc20" && weth && sameAddress(t.address, weth)
      ? nativeSymbol
      : t?.symbol;

  const pool = usePairState(pair.token0, pair.token1, address);
  const state = pool.data;
  const walletLp = state?.userLp ?? 0n;
  const liquidity = liquidityForPercent(walletLp, pct, isMax);
  const out = state
    ? removalAmounts(liquidity, state.reserveA, state.reserveB, state.totalSupply)
    : undefined;
  const minA = out ? minimumOut(out.amountA, slippageBps) : 0n;
  const minB = out ? minimumOut(out.amountB, slippageBps) : 0n;
  const ownsNearlyAll =
    state && state.totalSupply > 0n && walletLp * 100n >= state.totalSupply * 99n;

  const allowance = useReadContract({
    chainId: dep.chainId,
    address: pair.address,
    abi: aetherPairAbi,
    functionName: "allowance",
    args: address && dep.isSupported ? [address, dep.contracts.router] : undefined,
    query: { enabled: Boolean(address && dep.isSupported) },
  });
  const staked = useReadContract({
    chainId: dep.chainId,
    address: dep.isSupported ? dep.contracts.farm : undefined,
    abi: masterFarmAbi,
    functionName: "userInfo",
    args: address ? [BigInt(pair.pid), address] : undefined,
    query: { enabled: Boolean(address && dep.isSupported) },
  });
  const stakedLp = staked.data?.[0] ?? 0n;

  async function remove(permit?: PermitSig, deadline = deadlineFromNow(deadlineMin)) {
    if (!address || !dep.isSupported || !out || !tokA || !tokB) return;
    const call = buildRemoveLiquidityCall({
      tokenA: pair.token0,
      tokenB: pair.token1,
      weth: dep.contracts.weth,
      receiveNative,
      liquidity,
      minA,
      minB,
      recipient: address,
      deadline,
      permit,
    });
    const { ok } = await runTx({
      kind: "removeLiquidity",
      summary: `Remove ${formatTokenAmount(out.amountA, tokA.decimals)} ${shown(tokA)} + ${formatTokenAmount(out.amountB, tokB.decimals)} ${shown(tokB)}`,
      onState: setRemoveTx,
      send: () =>
        sendRemoveLiquidity(config, {
          chainId: dep.chainId,
          router: dep.contracts.router,
          account: address,
          call,
        }),
    });
    if (ok) {
      setPct(0);
      setIsMax(false);
      setFallbackReason(undefined);
    }
  }

  async function signAndRemove() {
    if (!address || !dep.isSupported) return;
    const deadline = deadlineFromNow(deadlineMin);
    let permit: PermitSig;
    setSigning(true);
    try {
      permit = await signLpPermit(config, {
        chainId: dep.chainId,
        pair: pair.address,
        owner: address,
        spender: dep.contracts.router,
        value: liquidity,
        deadline,
      });
    } catch (e) {
      setFallbackReason(
        isUserRejection(e)
          ? "You declined the permit signature, so this will use a separate approval transaction instead: approve the LP token, then remove."
          : `Your wallet couldn't sign the permit (${describeSwapError(e)}), so this will use a separate approval transaction instead: approve the LP token, then remove.`,
      );
      return;
    } finally {
      setSigning(false);
    }
    await remove(permit, deadline);
  }

  async function approveLp() {
    if (!address || !dep.isSupported) return;
    const { ok } = await runTx({
      kind: "approve",
      summary: `Approve ${formatTokenAmount(liquidity, 18)} ${pair.label} LP`,
      onState: setApproveTx,
      send: () =>
        sendApprove(config, {
          chainId: dep.chainId,
          token: pair.address,
          spender: dep.contracts.router,
          amount: liquidity,
          kind: "exact",
          account: address,
        }),
    });
    if (ok) setApproveTx(IDLE_TX);
  }

  const button = getRemoveButtonState({
    connected: isConnected,
    chain: chainStatus,
    liquidity,
    walletLp,
    allowanceCovers: allowance.data !== undefined && liquidity > 0n && allowance.data >= liquidity,
    permitFallback: fallbackReason !== undefined,
    signing,
    approval: busyOf(approveTx),
    remove: busyOf(removeTx),
  });

  function onButton() {
    switch (button.action) {
      case "connect":
        return setConnectOpen(true);
      case "switchChain":
        if (PREFERRED_DEPLOYED_CHAIN_ID !== undefined) switchTo(PREFERRED_DEPLOYED_CHAIN_ID);
        return;
      case "sign":
        return void signAndRemove();
      case "approveLp":
        return void approveLp();
      case "remove":
        return void remove();
      default:
        return;
    }
  }

  const lastTx = removeTx.phase !== "idle" ? removeTx : approveTx;

  return (
    <Panel className="w-full">
      <h1 className="font-display text-xl font-semibold tracking-wide">Remove liquidity</h1>
      <p className="mt-1 flex items-center gap-2 text-sm text-ink-muted">
        <TokenIcon symbol={tokA?.symbol ?? "?"} size={18} />
        <TokenIcon symbol={tokB?.symbol ?? "?"} size={18} />
        {pair.label} · LP in wallet{" "}
        <span className="num text-ink">{formatTokenAmount(walletLp, 18)}</span>
      </p>

      <div className="mt-5">
        <div className="flex items-baseline justify-between">
          <label htmlFor={sliderId} className="text-sm text-ink-muted">
            Amount to remove
          </label>
          <span className="num text-3xl">{isMax ? "100" : pct}%</span>
        </div>
        <input
          id={sliderId}
          type="range"
          min={0}
          max={100}
          step={1}
          value={isMax ? 100 : pct}
          onChange={(e) => {
            const v = Number(e.target.value);
            setPct(v);
            setIsMax(v === 100);
          }}
          className="mt-2 w-full accent-[var(--color-primary)]"
        />
        <div className="mt-2 flex gap-2">
          {CHIPS.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={!isMax && pct === c}
              onClick={() => {
                setPct(c);
                setIsMax(false);
              }}
              className={cn(
                "num flex-1 rounded-lg border py-1.5 text-sm",
                !isMax && pct === c
                  ? "border-primary/60 bg-primary-soft text-primary"
                  : "border-line text-ink-muted hover:text-ink",
              )}
            >
              {c}%
            </button>
          ))}
          <button
            type="button"
            aria-pressed={isMax}
            onClick={() => {
              setPct(100);
              setIsMax(true);
            }}
            className={cn(
              "flex-1 rounded-lg border py-1.5 text-sm font-medium",
              isMax
                ? "border-primary/60 bg-primary-soft text-primary"
                : "border-line text-ink-muted hover:text-ink",
            )}
          >
            MAX
          </button>
        </div>
        {isMax && (
          <p className="mt-2 text-xs text-ink-subtle">
            MAX removes your exact LP balance, so no dust is left behind.
          </p>
        )}
      </div>

      {hasWeth && (
        <label className="mt-4 flex items-center justify-between gap-4 text-sm">
          <span>Receive as {nativeSymbol} (unwrapped)</span>
          <input
            type="checkbox"
            role="switch"
            checked={receiveNative}
            onChange={(e) => setReceiveNative(e.target.checked)}
            className="size-5 accent-[var(--color-primary)]"
          />
        </label>
      )}

      {out && tokA && tokB && (
        <dl className="mt-4 rounded-2xl border border-line bg-panel px-4 py-2 text-sm">
          {(
            [
              [tokA, out.amountA, minA],
              [tokB, out.amountB, minB],
            ] as const
          ).map(([t, amt, min]) => (
            <div key={t.id} className="flex justify-between gap-4 py-1.5">
              <dt className="flex items-center gap-2 text-ink-muted">
                <TokenIcon symbol={shown(t) ?? "?"} size={18} />
                {shown(t)}
              </dt>
              <dd className="text-right">
                <span className="num">{formatTokenAmount(amt, t.decimals)}</span>
                <span className="block text-xs text-ink-subtle">
                  at least <span className="num">{formatTokenAmount(min, t.decimals)}</span> after
                  slippage
                </span>
              </dd>
            </div>
          ))}
          <div className="flex justify-between gap-4 py-1.5">
            <dt className="text-ink-muted">LP burned</dt>
            <dd className="num">{formatTokenAmount(liquidity, 18)}</dd>
          </div>
        </dl>
      )}

      {stakedLp > 0n && (
        <p className="mt-3 rounded-xl border border-secondary/30 bg-secondary-soft p-3 text-sm text-secondary">
          You also have <span className="num">{formatTokenAmount(stakedLp, 18)}</span> LP staked in
          the farm. Staked LP can't be removed here: unstake it on the Farms page first.
        </p>
      )}
      {ownsNearlyAll && (
        <p className="mt-3 text-xs text-ink-muted">
          You hold nearly all of this pool. {MINIMUM_LIQUIDITY.toString()} wei of LP was locked
          forever by the first deposit (MINIMUM_LIQUIDITY), so a tiny residue of each token always
          stays in the pool, even after you remove 100% of yours.
        </p>
      )}
      {fallbackReason && (
        <p
          role="status"
          className="mt-3 rounded-xl border border-warning/30 bg-warning-soft p-3 text-sm text-warning"
        >
          {fallbackReason}
        </p>
      )}
      {!fallbackReason && button.action === "sign" && (
        <p className="mt-3 text-xs text-ink-subtle">
          You'll sign a permit (free, off-chain) instead of sending a separate LP approval
          transaction.
        </p>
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
      <ConnectModal open={connectOpen} onClose={() => setConnectOpen(false)} />
    </Panel>
  );
}

export function PickPositionHint() {
  return (
    <Panel>
      <h1 className="font-display text-xl font-semibold">Remove liquidity</h1>
      <p className="mt-2 text-ink-muted">
        Pick a position to remove from on the{" "}
        <Link to="/liquidity" className="text-primary">
          Liquidity
        </Link>{" "}
        page.
      </p>
    </Panel>
  );
}
