import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import type { Address } from "viem";
import { useAccount, useConfig } from "wagmi";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { Skeleton } from "@/components/ui/Skeleton";
import { TokenIcon } from "@/components/ui/TokenIcon";
import { TxStatusLine } from "@/components/ui/TxStatusLine";
import { ConnectModal } from "@/components/wallet/ConnectModal";
import { useActiveChainId } from "@/hooks/useActiveChainId";
import { useChainDeployment } from "@/hooks/useChainDeployment";
import { useChainStatus } from "@/hooks/useChainStatus";
import { useFaucet } from "@/hooks/useFaucet";
import { useSwitchToChain } from "@/hooks/useSwitchToChain";
import { useTxRunner, type TxState } from "@/hooks/useTxRunner";
import { chainLabel } from "@/lib/chainMeta";
import { PREFERRED_DEPLOYED_CHAIN_ID } from "@/lib/deployedChains";
import { chainNow, faucetTokens, sendFaucetClaim } from "@/lib/faucet/actions";
import {
  claimAllInSequence,
  cooldownProgress,
  describeClaimAll,
  formatCountdown,
  getClaimButtonState,
  nearCap,
  secondsUntil,
  type ClaimBusy,
} from "@/lib/faucet/faucet";
import { formatTokenAmount } from "@/lib/format";
import { NativeFaucetPanel } from "./NativeFaucetPanel";

const busyOf = (t: TxState | undefined): ClaimBusy =>
  t && (t.phase === "signing" || t.phase === "pending") ? t.phase : "idle";

/** SVG ring filling toward the ready time. */
function CooldownRing({ progress, label }: { progress: number; label: string }) {
  const r = 16;
  const c = 2 * Math.PI * r;
  return (
    <svg
      viewBox="0 0 40 40"
      className="size-10 -rotate-90"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress * 100)}
    >
      <circle cx="20" cy="20" r={r} fill="none" stroke="var(--color-line)" strokeWidth="4" />
      <circle
        cx="20"
        cy="20"
        r={r}
        fill="none"
        stroke="var(--color-primary)"
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - progress)}
      />
    </svg>
  );
}

export function FaucetPanel() {
  const config = useConfig();
  const dep = useChainDeployment();
  const activeChainId = useActiveChainId();
  const { address, isConnected } = useAccount();
  const chainStatus = useChainStatus();
  const { switchTo } = useSwitchToChain();
  const runTx = useTxRunner(dep.chainId, address);
  const faucet = useFaucet(address);
  const [txs, setTxs] = useState<Record<string, TxState>>({});
  const [claimed, setClaimed] = useState<string[]>([]);
  const [batch, setBatch] = useState<{ index: number; total: number; symbol: string }>();
  const [batchReport, setBatchReport] = useState<string>();
  const [connectOpen, setConnectOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // One clock for every countdown; re-enables buttons at zero without a refetch.
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const data = faucet.data;
  const now = data ? chainNow(data, nowMs) : nowMs / 1000;
  const states = useMemo(() => new Map(data?.tokens.map((t) => [t.symbol, t])), [data]);

  if (!dep.isSupported) {
    return (
      <div className="flex flex-col gap-4">
        <Panel>
          <p className="text-sm">
            Aether isn't deployed on {chainLabel(activeChainId)}, so there are no test tokens to
            claim here.{" "}
            {PREFERRED_DEPLOYED_CHAIN_ID !== undefined && (
              <button
                type="button"
                className="text-primary underline"
                onClick={() => {
                  if (PREFERRED_DEPLOYED_CHAIN_ID !== undefined)
                    switchTo(PREFERRED_DEPLOYED_CHAIN_ID);
                }}
              >
                Switch to {chainLabel(PREFERRED_DEPLOYED_CHAIN_ID)}
              </button>
            )}
          </p>
        </Panel>
        <NativeFaucetPanel chainId={activeChainId} />
      </div>
    );
  }

  const tokens = faucetTokens(dep.deployment);
  const setTx = (sym: string) => (s: TxState) => setTxs((m) => ({ ...m, [sym]: s }));

  async function claimOne(sym: string, token: Address) {
    if (!address) return { ok: false };
    setClaimed((c) => c.filter((x) => x !== sym));
    const res = await runTx({
      kind: "faucet",
      summary: `Claim 1,000 ${sym} from the faucet`,
      onState: setTx(sym),
      send: () => sendFaucetClaim(config, { chainId: dep.chainId, token, account: address }),
    });
    if (res.ok) setClaimed((c) => [...c, sym]);
    return { ok: res.ok, rejected: res.rejected };
  }

  const stateFor = (sym: string, batchRunning = false) => {
    const s = states.get(sym);
    return getClaimButtonState({
      connected: isConnected,
      chain: chainStatus,
      readyAt: s?.readyAt,
      chainNowSec: now,
      totalSupply: s?.totalSupply,
      maxSupply: s?.maxSupply,
      faucetAmount: s?.faucetAmount,
      busy: busyOf(txs[sym]),
      batchRunning,
    });
  };
  const ready = tokens.filter((t) => stateFor(t.symbol).action === "claim");
  const cooling = data?.tokens.filter((t) => secondsUntil(t.readyAt, now) > 0) ?? [];
  const allCooling = data !== undefined && cooling.length === tokens.length;
  const nextReady = cooling.reduce<number | undefined>((min, t) => {
    const left = secondsUntil(t.readyAt, now);
    return min === undefined || left < min ? left : min;
  }, undefined);

  async function claimAll() {
    setBatchReport(undefined);
    const report = await claimAllInSequence(
      ready.map((t) => t.symbol),
      (sym) => {
        const t = tokens.find((x) => x.symbol === sym);
        return t ? claimOne(sym, t.address) : Promise.resolve({ ok: false });
      },
      ({ index, total, key }) => setBatch({ index, total, symbol: key }),
    );
    setBatch(undefined);
    setBatchReport(describeClaimAll(report));
  }

  const onCardButton = (sym: string, token: Address) => {
    const s = stateFor(sym, batch !== undefined);
    if (s.action === "connect") setConnectOpen(true);
    else if (s.action === "switchChain" && PREFERRED_DEPLOYED_CHAIN_ID !== undefined)
      switchTo(PREFERRED_DEPLOYED_CHAIN_ID);
    else if (s.action === "claim") void claimOne(sym, token);
  };

  return (
    <div className="flex flex-col gap-4">
      <Panel className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <div role="status">
          {!isConnected ? (
            <p>Connect a wallet to claim. Each token gives 1,000 every 12 hours, per address.</p>
          ) : chainStatus.kind !== "ok" ? (
            <p className="text-warning">
              Your wallet is on a network without Aether. Switch to claim.
            </p>
          ) : batch ? (
            <p>
              Claiming <span className="num">{batch.index}</span> of{" "}
              <span className="num">{batch.total}</span>: {batch.symbol}…
            </p>
          ) : allCooling && nextReady !== undefined ? (
            <p>
              Every token is on cooldown. The next one is ready in{" "}
              <span className="num">{formatCountdown(nextReady)}</span>.
            </p>
          ) : (
            <p>
              <span className="num">{ready.length}</span> of{" "}
              <span className="num">{tokens.length}</span> tokens ready to claim.
            </p>
          )}
          {batchReport && <p className="mt-1 text-ink-muted">{batchReport}</p>}
        </div>
        {!isConnected ? (
          <Button onClick={() => setConnectOpen(true)}>Connect wallet</Button>
        ) : chainStatus.kind !== "ok" ? (
          <Button
            onClick={() => {
              if (PREFERRED_DEPLOYED_CHAIN_ID !== undefined) switchTo(PREFERRED_DEPLOYED_CHAIN_ID);
            }}
          >
            Switch network
          </Button>
        ) : (
          <Button
            disabled={ready.length === 0 || batch !== undefined}
            onClick={() => void claimAll()}
          >
            {batch
              ? `Claiming ${batch.index} of ${batch.total}…`
              : `Claim all${ready.length > 0 ? ` (${ready.length})` : ""}`}
          </Button>
        )}
      </Panel>

      {claimed.length > 0 && (
        <p className="rounded-xl border border-positive/30 bg-positive-soft px-3 py-2 text-sm">
          Claimed {claimed.join(", ")}.{" "}
          <Link to="/swap" className="font-medium text-primary">
            Swap them now →
          </Link>
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tokens.map((t) => {
          const s = states.get(t.symbol);
          const btn = stateFor(t.symbol, batch !== undefined);
          const left = s ? secondsUntil(s.readyAt, now) : 0;
          const tx = txs[t.symbol];
          return (
            <Panel
              key={t.symbol}
              aria-label={`${t.symbol} faucet`}
              className="lift flex flex-col gap-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <TokenIcon symbol={t.symbol} size={28} />
                  <div>
                    <h2 className="font-semibold">{t.symbol}</h2>
                    <p className="text-xs text-ink-muted">
                      {t.name} · {t.decimals} decimals
                    </p>
                  </div>
                </div>
                {s && left > 0 && (
                  <CooldownRing
                    progress={cooldownProgress(s.readyAt, now)}
                    label={`${t.symbol} cooldown`}
                  />
                )}
              </div>
              <dl className="grid grid-cols-2 gap-y-1 text-sm">
                <dt className="text-ink-muted">Your balance</dt>
                <dd className="num text-right">
                  {!isConnected ? (
                    "—"
                  ) : s ? (
                    formatTokenAmount(s.balance, t.decimals)
                  ) : (
                    <Skeleton className="ml-auto h-4 w-16" />
                  )}
                </dd>
                <dt className="text-ink-muted">Per claim</dt>
                <dd className="num text-right">1,000 {t.symbol}</dd>
              </dl>
              {left > 0 && (
                <p className="text-xs text-ink-muted">
                  Ready in{" "}
                  <span className="num text-ink" data-testid={`countdown-${t.symbol}`}>
                    {formatCountdown(left)}
                  </span>
                </p>
              )}
              {s && nearCap(s) && btn.label !== "Supply cap reached" && (
                <p className="text-xs text-warning">Less than 1% of the supply cap is left.</p>
              )}
              {btn.reason && btn.label === "Supply cap reached" && (
                <p className="text-xs text-warning">{btn.reason}</p>
              )}
              <Button
                className="w-full"
                disabled={btn.disabled}
                onClick={() => onCardButton(t.symbol, t.address)}
              >
                {btn.label}
              </Button>
              {tx && tx.phase !== "idle" && <TxStatusLine tx={tx} chainId={dep.chainId} />}
            </Panel>
          );
        })}
      </div>

      <NativeFaucetPanel chainId={activeChainId} />
      <ConnectModal open={connectOpen} onClose={() => setConnectOpen(false)} />
    </div>
  );
}
