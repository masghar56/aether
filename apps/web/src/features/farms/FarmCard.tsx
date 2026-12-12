import { useId, useState } from "react";
import { announce } from "@/stores/announcerStore";
import { Link } from "react-router";
import { formatUnits, type Address } from "viem";
import { useConfig } from "wagmi";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Panel } from "@/components/ui/Panel";
import { TokenIcon } from "@/components/ui/TokenIcon";
import { Tooltip } from "@/components/ui/Tooltip";
import { TxStatusLine } from "@/components/ui/TxStatusLine";
import { IDLE_TX, useTxRunner, type TxState } from "@/hooks/useTxRunner";
import { cn } from "@/lib/cn";
import { readFarmOutcome, sendFarmWrite, type FarmTxOutcome } from "@/lib/farms/actions";
import { getFarmButtonState, getHarvestState, type FarmBusy } from "@/lib/farms/buttonState";
import { farmAmount, formatMultiplier, type Runway } from "@/lib/farms/math";
import type { FarmRow } from "@/lib/farms/rows";
import { formatApr, formatPercent, formatTokenAmount, formatUsd } from "@/lib/format";
import { sendApprove } from "@/lib/swap/execute";
import type { ChainStatus } from "@/lib/swap/buttonState";
import { EmergencyWithdrawModal } from "./EmergencyWithdrawModal";
import { PendingReward } from "./PendingReward";

const busyOf = (t: TxState): FarmBusy =>
  t.phase === "signing" || t.phase === "pending" ? t.phase : "idle";

export interface FarmCardProps {
  row: FarmRow;
  chainId: number;
  farm: Address;
  account: Address | undefined;
  connected: boolean;
  chain: ChainStatus;
  readAtMs: number;
  blockTimeMs: number | undefined;
  rewardSymbol: string;
  rewardDecimals: number;
  runway: Runway;
  aprTooltip: string;
  onConnect: () => void;
  onSwitchChain: () => void;
}

export function FarmCard(p: FarmCardProps) {
  const { row } = p;
  const config = useConfig();
  const runTx = useTxRunner(p.chainId, p.account);
  const amountId = useId();
  const [mode, setMode] = useState<"stake" | "unstake">(row.staked > 0n ? "unstake" : "stake");
  const [input, setInput] = useState("");
  const [isMax, setIsMax] = useState(false);
  const [approveTx, setApproveTx] = useState<TxState>(IDLE_TX);
  const [tx, setTx] = useState<TxState>(IDLE_TX);
  const [harvestTx, setHarvestTx] = useState<TxState>(IDLE_TX);
  const [emergencyTx, setEmergencyTx] = useState<TxState>(IDLE_TX);
  const [outcome, setOutcome] = useState<FarmTxOutcome | undefined>();
  const [emergencyOpen, setEmergencyOpen] = useState(false);

  const available = mode === "stake" ? row.walletLp : row.staked;
  const amount = farmAmount({ input, isMax, balance: available });
  const noLp = row.walletLp === 0n && row.staked === 0n;
  const fmtLp = (v: bigint) => formatTokenAmount(v, 18);
  const fmtReward = (v: bigint) => formatTokenAmount(v, p.rewardDecimals);

  async function run(
    kind: "stake" | "unstake" | "harvest" | "emergencyWithdraw",
    summary: string,
    write: Parameters<typeof sendFarmWrite>[1]["write"],
    onState: (s: TxState) => void,
  ) {
    const account = p.account;
    if (!account) return;
    setOutcome(undefined);
    const res = await runTx({
      kind,
      summary,
      onState,
      send: () => sendFarmWrite(config, { chainId: p.chainId, farm: p.farm, account, write }),
    });
    if (res.ok && res.receipt) {
      const o = readFarmOutcome(res.receipt.logs, { farm: p.farm, account });
      setOutcome(o);
      // The outcome box below is visual; say what was paid or forfeited.
      if (o?.shortfall)
        announce(
          `The farm ran short: owed ${fmtReward(o.shortfall.requested)} ${p.rewardSymbol}, paid ${fmtReward(o.shortfall.paid)}. The rest is forfeited.`,
          { assertive: true },
        );
      else if (o?.emergencyAmount !== undefined)
        announce(`Returned ${fmtLp(o.emergencyAmount)} LP. Pending rewards were forfeited.`);
      else if (o && o.paid > 0n) announce(`Received ${fmtReward(o.paid)} ${p.rewardSymbol}.`);
      setInput("");
      setIsMax(false);
    }
  }

  async function approve() {
    const account = p.account;
    if (!account || amount === undefined) return;
    const { ok } = await runTx({
      kind: "approve",
      summary: `Approve ${fmtLp(amount)} ${row.label} LP for the farm`,
      onState: setApproveTx,
      send: () =>
        sendApprove(config, {
          chainId: p.chainId,
          token: row.pair,
          spender: p.farm,
          amount,
          kind: "exact",
          account,
        }),
    });
    if (ok) setApproveTx(IDLE_TX);
  }

  const button = getFarmButtonState({
    mode,
    connected: p.connected,
    chain: p.chain,
    amount,
    available,
    allowanceCovers: amount !== undefined && row.allowance >= amount,
    approval: busyOf(approveTx),
    tx: busyOf(tx),
  });
  const harvest = getHarvestState({
    pending: row.pending,
    busy: busyOf(harvestTx),
    connected: p.connected && p.chain.kind === "ok",
  });

  function onButton() {
    if (amount === undefined) return;
    switch (button.action) {
      case "connect":
        return p.onConnect();
      case "switchChain":
        return p.onSwitchChain();
      case "approve":
        return void approve();
      case "stake":
        return void run(
          "stake",
          `Stake ${fmtLp(amount)} ${row.label} LP`,
          { fn: "deposit", pid: row.pid, amount },
          setTx,
        );
      case "unstake":
        return void run(
          "unstake",
          `Unstake ${fmtLp(amount)} ${row.label} LP`,
          { fn: "withdraw", pid: row.pid, amount },
          setTx,
        );
      default:
        return;
    }
  }

  const lastTx = [emergencyTx, harvestTx, tx, approveTx].find((t) => t.phase !== "idle");
  const inactive = row.allocPoint === 0n;

  return (
    <Panel className="lift flex flex-col gap-4" aria-label={`${row.label} farm`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <TokenIcon symbol={row.sym0} size={24} />
          <TokenIcon symbol={row.sym1} size={24} />
          <h2 className="font-display text-lg font-semibold tracking-wide">{row.label}</h2>
        </div>
        <span
          className="num rounded-full border border-primary/40 bg-primary-soft px-2 py-0.5 text-xs text-primary"
          title={`${formatPercent(row.share * 100, { decimals: 1 })} of the farm's emission`}
        >
          {inactive ? "inactive" : formatMultiplier(row.multiplier)}
        </span>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <dt className="text-ink-muted">
          <span className="inline-flex items-center gap-1">
            APR
            <Tooltip content={p.aprTooltip}>
              <button
                type="button"
                aria-label="How APR is estimated"
                className="-m-1 inline-flex size-6 items-center justify-center text-ink-subtle hover:text-ink"
              >
                <Icon name="info" size={14} />
              </button>
            </Tooltip>
          </span>
        </dt>
        <dd className="num text-right">
          {p.runway.level === "empty" ? (
            <span className="text-warning" title="The farm has no AETH left to pay">
              0% (unfunded)
            </span>
          ) : row.apr !== undefined ? (
            <span title="Approximate">≈ {formatApr(row.apr)}</span>
          ) : (
            <span className="text-ink-subtle">{row.totalStaked === 0n ? "no stakers" : "—"}</span>
          )}
        </dd>
        <dt className="text-ink-muted">Emission share</dt>
        <dd className="num text-right">{formatPercent(row.share * 100, { decimals: 1 })}</dd>
        <dt className="text-ink-muted">Total staked</dt>
        <dd className="num text-right">
          {row.totalStakedUsd !== undefined
            ? formatUsd(row.totalStakedUsd, { compact: true })
            : `${fmtLp(row.totalStaked)} LP`}
        </dd>
        <dt className="text-ink-muted">Your stake</dt>
        <dd className="num text-right">
          {fmtLp(row.staked)} LP
          {row.stakedUsd !== undefined && row.staked > 0n && (
            <span className="block text-xs text-ink-subtle">
              {formatUsd(row.stakedUsd, { compact: true })}
            </span>
          )}
        </dd>
        <dt className="text-ink-muted">Pending</dt>
        <dd className="text-right" data-testid={`pending-${row.pid}`}>
          <PendingReward
            pending={row.pending}
            readAtMs={p.readAtMs}
            amount={row.staked}
            rewardDebt={row.rewardDebt}
            ratePerBlock={row.userRatePerBlock}
            blockTimeMs={p.blockTimeMs ?? 12_000}
            decimals={p.rewardDecimals}
            symbol={p.rewardSymbol}
          />
        </dd>
      </dl>

      {(p.runway.level === "low" || p.runway.level === "empty") && (
        <p
          role="alert"
          className="rounded-xl border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning"
        >
          {p.runway.level === "empty"
            ? `The farm is out of ${p.rewardSymbol}: harvests pay nothing, and what you're owed is forfeited, not kept for later.`
            : `The farm is nearly out of ${p.rewardSymbol}: harvests may be paid only in part, and the rest is forfeited.`}
        </p>
      )}

      {noLp && p.connected ? (
        <p className="rounded-xl border border-line bg-panel px-3 py-3 text-sm text-ink-muted">
          You don't hold any {row.label} LP.{" "}
          <Link
            to={`/liquidity/add?a=${row.sym0}&b=${row.sym1}`}
            className="font-medium text-primary"
          >
            Add liquidity to {row.label}
          </Link>{" "}
          to get LP tokens you can stake here.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {/* A two-way toggle, not tabs (no tab panels, no arrow-key model): pressed buttons. */}
          <div role="group" aria-label="Stake or unstake" className="flex gap-1 text-sm">
            {(["stake", "unstake"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => {
                  setMode(m);
                  setInput("");
                  setIsMax(false);
                }}
                className={cn(
                  "flex-1 rounded-lg border py-1.5 capitalize",
                  mode === m
                    ? "border-primary/60 bg-primary-soft text-primary"
                    : "border-line text-ink-muted hover:text-ink",
                )}
              >
                {m}
              </button>
            ))}
          </div>
          <label htmlFor={amountId} className="flex justify-between text-xs text-ink-muted">
            <span>{mode === "stake" ? "LP to stake" : "LP to unstake"}</span>
            <span>
              {mode === "stake" ? "In wallet" : "Staked"}:{" "}
              <span className="num text-ink">{fmtLp(available)}</span>
            </span>
          </label>
          <div className="flex gap-2">
            <input
              id={amountId}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.0"
              value={isMax ? formatUnits(available, 18) : input}
              onChange={(e) => {
                setIsMax(false);
                setInput(e.target.value.replace(",", "."));
              }}
              className="num h-11 min-w-0 flex-1 rounded-[var(--radius-control)] border border-line bg-bg-raised/60 px-3 focus:border-primary/60"
            />
            <Button
              variant="ghost"
              aria-pressed={isMax}
              onClick={() => setIsMax(true)}
              disabled={available === 0n}
            >
              MAX
            </Button>
          </div>
          <Button onClick={onButton} disabled={button.disabled} className="w-full">
            {button.label}
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          variant="ghost"
          size="sm"
          disabled={harvest.disabled}
          onClick={() =>
            void run(
              "harvest",
              `Harvest ${fmtReward(row.pending)} ${p.rewardSymbol} from ${row.label}`,
              { fn: "harvest", pid: row.pid },
              setHarvestTx,
            )
          }
        >
          {harvest.label}
        </Button>
        {row.staked > 0n && (
          <button
            type="button"
            onClick={() => setEmergencyOpen(true)}
            className="text-xs text-ink-subtle underline hover:text-negative"
          >
            Emergency withdraw
          </button>
        )}
      </div>

      {lastTx && <TxStatusLine tx={lastTx} chainId={p.chainId} />}
      {outcome &&
        (outcome.paid > 0n || outcome.shortfall || outcome.emergencyAmount !== undefined) && (
          <div
            className={cn(
              "rounded-xl border px-3 py-2 text-sm",
              outcome.shortfall
                ? "border-warning/40 bg-warning-soft text-warning"
                : "border-line bg-panel text-ink-muted",
            )}
          >
            {outcome.emergencyAmount !== undefined && (
              <p>
                Returned <span className="num">{fmtLp(outcome.emergencyAmount)}</span> LP. Pending
                rewards were forfeited.
              </p>
            )}
            {outcome.paid > 0n && !outcome.shortfall && (
              <p>
                Received <span className="num">{fmtReward(outcome.paid)}</span> {p.rewardSymbol}.
              </p>
            )}
            {outcome.shortfall && (
              <p>
                The farm ran short: you were owed{" "}
                <span className="num">{fmtReward(outcome.shortfall.requested)}</span>{" "}
                {p.rewardSymbol} but it could only pay{" "}
                <span className="num">{fmtReward(outcome.shortfall.paid)}</span>. The rest is
                forfeited, not owed later.
              </p>
            )}
          </div>
        )}

      <EmergencyWithdrawModal
        open={emergencyOpen}
        onClose={() => setEmergencyOpen(false)}
        onConfirm={() => {
          setEmergencyOpen(false);
          void run(
            "emergencyWithdraw",
            `Emergency withdraw ${fmtLp(row.staked)} ${row.label} LP (rewards forfeited)`,
            { fn: "emergencyWithdraw", pid: row.pid },
            setEmergencyTx,
          );
        }}
        label={row.label}
        staked={row.staked}
        pending={row.pending}
        rewardSymbol={p.rewardSymbol}
        rewardDecimals={p.rewardDecimals}
        busy={busyOf(emergencyTx)}
      />
    </Panel>
  );
}
