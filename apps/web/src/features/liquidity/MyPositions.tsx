import { Link } from "react-router";
import { formatUnits } from "viem";
import { useAccount } from "wagmi";
import { Panel } from "@/components/ui/Panel";
import { Skeleton } from "@/components/ui/Skeleton";
import { TokenIcon } from "@/components/ui/TokenIcon";
import { useChainDeployment } from "@/hooks/useChainDeployment";
import { usePoolPrices } from "@/hooks/usePoolPrices";
import { usePositions } from "@/hooks/usePositions";
import { chainLabel } from "@/lib/chainMeta";
import { formatPercent, formatTokenAmount, formatUsd } from "@/lib/format";
import { MINIMUM_LIQUIDITY, positionBreakdown } from "@/lib/liquidity/math";

/** Your LP across the deployment's pools, counting both wallet and farm-staked LP. */
export function MyPositions() {
  const { address } = useAccount();
  const dep = useChainDeployment();
  const prices = usePoolPrices();
  const positions = usePositions(address);

  if (!dep.isSupported) return null;
  const tokenOf = (addr: string) =>
    dep.tokens.find((t) => t.address.toLowerCase() === addr.toLowerCase());

  return (
    <Panel aria-labelledby="positions-title">
      <h2 id="positions-title" className="font-display text-lg font-semibold tracking-wide">
        Your positions
      </h2>
      {!address ? (
        <p className="mt-3 text-sm text-ink-muted">
          Connect a wallet to see your liquidity positions.
        </p>
      ) : positions.isLoading ? (
        <div className="mt-3 flex flex-col gap-2">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : positions.isError ? (
        <p className="mt-3 text-sm text-negative">
          Couldn't read your positions.{" "}
          <button type="button" className="underline" onClick={() => void positions.refetch()}>
            Retry
          </button>
        </p>
      ) : (
        (() => {
          const rows = (positions.data ?? [])
            .map((p) => ({
              p,
              pair: dep.deployment.pairs[p.pairIndex],
              b: positionBreakdown({
                walletLp: p.walletLp,
                stakedLp: p.stakedLp,
                totalSupply: p.totalSupply,
                reserveA: p.reserve0,
                reserveB: p.reserve1,
              }),
            }))
            .filter((r) => r.b.totalLp > 0n && r.pair);
          if (rows.length === 0) {
            return (
              <p className="mt-3 text-sm text-ink-muted">
                You don't have liquidity in any Aether pool on {chainLabel(dep.chainId)} yet.{" "}
                <Link to="/liquidity/add" className="text-primary">
                  Add liquidity
                </Link>
              </p>
            );
          }
          return (
            <ul className="mt-3 flex flex-col gap-3">
              {rows.map(({ p, pair, b }) => {
                if (!pair) return null;
                const t0 = tokenOf(pair.token0);
                const t1 = tokenOf(pair.token1);
                const v0 = t0 && prices.get(t0.address.toLowerCase());
                const v1 = t1 && prices.get(t1.address.toLowerCase());
                const value =
                  t0 && t1 && v0 !== undefined && v1 !== undefined
                    ? Number(formatUnits(b.amountA, t0.decimals)) * v0 +
                      Number(formatUnits(b.amountB, t1.decimals)) * v1
                    : undefined;
                return (
                  <li
                    key={pair.address}
                    className="rounded-2xl border border-line bg-panel p-4"
                    aria-label={`${pair.label} position`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-2 font-medium">
                        <TokenIcon symbol={t0?.symbol ?? "?"} size={22} />
                        <TokenIcon symbol={t1?.symbol ?? "?"} size={22} />
                        {pair.label}
                      </span>
                      <span className="num text-sm text-ink-muted">
                        {value !== undefined ? `≈ ${formatUsd(value)}` : ""} ·{" "}
                        {formatPercent(b.sharePct)} of pool
                      </span>
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                      <div>
                        <dt className="text-xs text-ink-subtle">Pooled {t0?.symbol}</dt>
                        <dd className="num">
                          {t0 ? formatTokenAmount(b.amountA, t0.decimals) : "—"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-ink-subtle">Pooled {t1?.symbol}</dt>
                        <dd className="num">
                          {t1 ? formatTokenAmount(b.amountB, t1.decimals) : "—"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-ink-subtle">LP in wallet</dt>
                        <dd className="num">{formatTokenAmount(p.walletLp, 18)}</dd>
                      </div>
                      <div>
                        <dt className="text-xs text-ink-subtle">LP staked in farm</dt>
                        <dd className="num">{formatTokenAmount(p.stakedLp, 18)}</dd>
                      </div>
                    </dl>
                    <div className="mt-3 flex gap-3 text-sm">
                      <Link
                        to={`/liquidity/add?a=${t0?.symbol ?? ""}&b=${t1?.symbol ?? ""}`}
                        className="text-primary"
                      >
                        Add more
                      </Link>
                      {p.walletLp > 0n ? (
                        <Link
                          to={`/liquidity/remove?pair=${pair.address}`}
                          className="text-primary"
                        >
                          Remove
                        </Link>
                      ) : (
                        <span className="text-ink-subtle">
                          All staked: unstake on Farms to remove
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          );
        })()
      )}
      <p className="mt-4 text-xs text-ink-subtle">
        Every pool keeps {MINIMUM_LIQUIDITY.toString()} wei of LP locked forever
        (MINIMUM_LIQUIDITY), so no pool can be drained to zero. You can still always remove 100% of
        your own LP.
      </p>
    </Panel>
  );
}
