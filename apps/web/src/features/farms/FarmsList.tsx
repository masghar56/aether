import { useMemo, useState } from "react";
import { useAccount } from "wagmi";
import { CHAINS } from "@aether/contracts/config/chains";
import { Panel } from "@/components/ui/Panel";
import { Skeleton } from "@/components/ui/Skeleton";
import { ConnectModal } from "@/components/wallet/ConnectModal";
import { useChainDeployment } from "@/hooks/useChainDeployment";
import { useChainStatus } from "@/hooks/useChainStatus";
import { useFarms } from "@/hooks/useFarms";
import { useSwitchToChain } from "@/hooks/useSwitchToChain";
import { cn } from "@/lib/cn";
import { PREFERRED_DEPLOYED_CHAIN_ID } from "@/lib/deployedChains";
import { farmRunway, formatRunway } from "@/lib/farms/math";
import { sortFarmRows, type FarmSortKey } from "@/lib/farms/rows";
import { formatTokenAmount } from "@/lib/format";
import { FarmCard } from "./FarmCard";

/** Every MasterFarm pool of the active chain's deployment, with the farm's funding up top. */
export function FarmsList() {
  const dep = useChainDeployment();
  const { address, isConnected } = useAccount();
  const chainStatus = useChainStatus();
  const { switchTo } = useSwitchToChain();
  const farms = useFarms(address);
  const [sort, setSort] = useState<FarmSortKey>("apr");
  const [connectOpen, setConnectOpen] = useState(false);

  const reward = dep.isSupported ? dep.tokens.find((t) => t.role === "reward") : undefined;
  const rewardSymbol = reward?.symbol ?? "AETH";
  const rewardDecimals = reward?.decimals ?? 18;
  const blockTimeMs = dep.isSupported ? dep.deployment.params.rewardBlockTimeMs : undefined;
  const snap = farms.snapshot.data;
  const runway = useMemo(
    () =>
      farmRunway({
        balance: snap?.farmBalance ?? 0n,
        rewardPerBlock: snap?.rewardPerBlock ?? 0n,
        blockTimeMs,
      }),
    [snap, blockTimeMs],
  );
  const rows = useMemo(
    () => (farms.rows ? sortFarmRows(farms.rows, sort) : undefined),
    [farms.rows, sort],
  );

  if (!dep.isSupported) return null;
  const isArbitrum = dep.chainId === CHAINS.arbitrumSepolia.id;
  const aprTooltip = [
    blockTimeMs !== undefined
      ? `Approximate. Assumes one block every ${blockTimeMs / 1000} s.`
      : "This deployment doesn't record its block-time assumption, so APR can't be computed.",
    isArbitrum
      ? "On Arbitrum, block.number follows L1 (~12 s), so rewards accrue per L1 block, not per L2 block."
      : "",
    `${rewardSymbol} is priced from the pools (USDC = $1).`,
    "Over the LP staked right now: it falls as more is staked, and it stops entirely when the farm's funding runs out.",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="flex flex-col gap-4">
      {snap && (
        <Panel
          className={cn(
            "flex flex-wrap items-center justify-between gap-3 text-sm",
            (runway.level === "low" || runway.level === "empty") && "border-warning/50",
          )}
          aria-label="Farm funding"
        >
          <p>
            Emits{" "}
            <span className="num">{formatTokenAmount(snap.rewardPerBlock, rewardDecimals)}</span>{" "}
            {rewardSymbol} per block{isArbitrum ? " (L1 block)" : ""}, paid from a pre-funded
            balance of{" "}
            <span className="num">{formatTokenAmount(snap.farmBalance, rewardDecimals)}</span>{" "}
            {rewardSymbol}. The farm never mints.
          </p>
          <p
            className={cn(
              "font-medium",
              runway.level === "low" || runway.level === "empty" ? "text-warning" : "text-ink",
            )}
            title="At the current rate. An upper bound: part of the balance is already owed as unharvested rewards."
          >
            {runway.level === "empty"
              ? "No rewards left to pay"
              : `Rewards last ${formatRunway(runway)}`}
          </p>
        </Panel>
      )}

      <div className="flex items-center justify-end gap-2 text-sm">
        <span className="text-ink-muted">Sort by</span>
        {(
          [
            ["apr", "APR"],
            ["stake", "Your stake"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-pressed={sort === k}
            onClick={() => setSort(k)}
            className={cn(
              "rounded-lg border px-3 py-1",
              sort === k
                ? "border-primary/60 bg-primary-soft text-primary"
                : "border-line text-ink-muted hover:text-ink",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {farms.snapshot.isLoading ? (
        <div className="grid gap-4 md:grid-cols-2">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-72 w-full" />
          ))}
        </div>
      ) : farms.snapshot.isError ? (
        <Panel>
          <p className="text-sm text-negative">
            Couldn't read the farm.{" "}
            <button
              type="button"
              className="underline"
              onClick={() => void farms.snapshot.refetch()}
            >
              Retry
            </button>
          </p>
        </Panel>
      ) : !rows || rows.length === 0 ? (
        <Panel>
          <p className="py-8 text-center text-ink-muted">
            There are no farm pools on this chain yet.
          </p>
        </Panel>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {rows.map((r) => (
            <FarmCard
              key={r.pid}
              row={r}
              chainId={dep.chainId}
              farm={dep.contracts.farm}
              account={address}
              connected={isConnected}
              chain={chainStatus}
              readAtMs={farms.readAtMs}
              blockTimeMs={blockTimeMs}
              rewardSymbol={rewardSymbol}
              rewardDecimals={rewardDecimals}
              runway={runway}
              aprTooltip={aprTooltip}
              onConnect={() => setConnectOpen(true)}
              onSwitchChain={() => {
                if (PREFERRED_DEPLOYED_CHAIN_ID !== undefined)
                  switchTo(PREFERRED_DEPLOYED_CHAIN_ID);
              }}
            />
          ))}
        </div>
      )}
      {!isConnected && rows && rows.length > 0 && (
        <p className="text-center text-xs text-ink-subtle">
          Connect a wallet to see your stake and pending {rewardSymbol}.
        </p>
      )}
      <ConnectModal open={connectOpen} onClose={() => setConnectOpen(false)} />
    </div>
  );
}
