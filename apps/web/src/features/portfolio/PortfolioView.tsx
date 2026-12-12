import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { CountUp } from "@/components/ui/CountUp";
import { Skeleton } from "@/components/ui/Skeleton";
import { TokenIcon } from "@/components/ui/TokenIcon";
import { ConnectModal } from "@/components/wallet/ConnectModal";
import { usePortfolio } from "@/hooks/usePortfolio";
import { chainLabel, getChainMeta } from "@/lib/chainMeta";
import { formatPercent, formatTokenAmount, formatUsd } from "@/lib/format";
import { aggregateChains, allocationSlices } from "@/lib/portfolio/valuation";
import { ActivityPanel } from "./ActivityPanel";

const usd = (v: number | undefined) => (v === undefined ? "unpriced" : formatUsd(v));

export function PortfolioView() {
  const { address, isConnected } = useAccount();
  const results = usePortfolio(address);
  const summary = aggregateChains(results);
  const [showZero, setShowZero] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);

  const queryClient = useQueryClient();
  const ok = results.flatMap((r) => (r.status === "ok" ? [r] : []));
  // No chain answered (and none is still loading): there is no total, not a total of $0.
  const noneAnswered = ok.length === 0 && summary.loading.length === 0;
  const retry = () => void queryClient.invalidateQueries({ queryKey: ["aether", "portfolio"] });
  const holdings = ok.flatMap((r) =>
    r.portfolio.holdings.map((h) => ({ ...h, chainId: r.chainId })),
  );
  const positions = ok.flatMap((r) =>
    r.portfolio.positions.map((x) => ({ ...x, chainId: r.chainId })),
  );
  const multi = results.length > 1;
  const tag = (chainId: number) => (multi ? ` · ${chainLabel(chainId)}` : "");
  const share = (v: number | undefined) =>
    summary.total > 0 && v !== undefined ? v / summary.total : 0;
  const visible = holdings
    .filter((h) => showZero || h.balance > 0n)
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  const zeroCount = holdings.filter((h) => h.balance === 0n).length;
  const unpriced = ok.reduce((s, r) => s + r.portfolio.unpriced, 0);

  const slices = useMemo(
    () =>
      allocationSlices([
        ...holdings.map((h) => ({ label: `${h.symbol}${tag(h.chainId)}`, value: h.value })),
        ...positions.map((x) => ({ label: `${x.label} LP${tag(x.chainId)}`, value: x.value })),
        ...(summary.rewards > 0 ? [{ label: "Pending rewards", value: summary.rewards }] : []),
      ]),
    // tag only depends on `multi`, which is static
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [holdings, positions, summary.rewards],
  );

  if (!isConnected || !address)
    return (
      <Panel className="flex flex-col items-start gap-3">
        <p className="text-sm text-ink-muted">
          Connect a wallet to see your tokens, LP positions and pending rewards on every chain
          Aether is deployed on.
        </p>
        <Button onClick={() => setConnectOpen(true)}>Connect wallet</Button>
        <ConnectModal open={connectOpen} onClose={() => setConnectOpen(false)} />
      </Panel>
    );

  return (
    <div className="flex flex-col gap-4">
      <Panel aria-label="Portfolio total" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-sm text-ink-muted">
              Total value{multi ? " across chains" : ""}
              {!summary.complete && ok.length > 0 ? " (partial)" : ""}
            </p>
            {ok.length === 0 && summary.loading.length > 0 ? (
              // One text-4xl line, figure-wide: the total lands without moving anything.
              <Skeleton className="num block h-10 w-[11ch] text-4xl" />
            ) : noneAnswered ? (
              <p className="font-display text-3xl text-ink-muted" data-testid="portfolio-total">
                Unavailable
              </p>
            ) : (
              <p className="num text-4xl" data-testid="portfolio-total">
                <CountUp value={summary.total} text={formatUsd(summary.total)} format={formatUsd} />
              </p>
            )}
          </div>
          {/* Stacked label/value rows on phones (the three figures collided at 390px). */}
          <dl className="grid w-full gap-x-6 gap-y-1 text-sm sm:w-auto sm:grid-cols-3">
            {(
              [
                ["Tokens", summary.tokens],
                ["LP positions", summary.lp],
                ["Pending rewards", summary.rewards],
              ] as const
            ).map(([label, v]) => (
              <div key={label} className="flex justify-between gap-4 sm:flex-col sm:gap-0">
                <dt className="text-ink-muted">{label}</dt>
                <dd className="num">
                  {noneAnswered ? (
                    <span className="text-ink-subtle">—</span>
                  ) : (
                    <CountUp value={v} text={formatUsd(v)} format={formatUsd} />
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </div>
        <p className="text-xs text-ink-subtle">
          Prices are pool-derived (USDC = $1, then through Aether's own pools), not oracle prices.
          On a testnet they're only as meaningful as the pools.
          {unpriced > 0 && ` ${unpriced} item(s) have no pool price and aren't counted.`}
        </p>
        {multi && (
          <ul className="flex flex-wrap gap-2 text-xs" aria-label="Per-chain breakdown">
            {summary.perChain.map((c) => {
              const r = results.find((x) => x.chainId === c.chainId);
              return (
                <li
                  key={c.chainId}
                  className="flex items-center gap-2 rounded-full border border-line px-3 py-1"
                >
                  <span
                    aria-hidden
                    className="size-2 rounded-full"
                    style={{ backgroundColor: getChainMeta(c.chainId)?.accent }}
                  />
                  {chainLabel(c.chainId)}
                  {c.status === "ok" ? (
                    <span className="num">{formatUsd(c.total ?? 0)}</span>
                  ) : c.status === "error" ? (
                    <span
                      className="text-negative"
                      title={r?.status === "error" ? r.error : undefined}
                    >
                      unavailable
                    </span>
                  ) : (
                    <span className="text-ink-subtle">loading…</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {summary.unavailable.length > 0 && (
          <p role="alert" className="text-xs text-warning">
            {noneAnswered
              ? `Couldn't reach ${summary.unavailable.map(chainLabel).join(", ")}: the RPC didn't respond, so there's nothing to total. `
              : `${summary.unavailable.map(chainLabel).join(", ")} didn't respond, so ${summary.unavailable.length === 1 ? "it isn't" : "they aren't"} in the total. It's not counted as $0. `}
            <button type="button" className="font-medium underline" onClick={retry}>
              Retry
            </button>
          </p>
        )}
      </Panel>

      {slices.length > 0 && (
        <Panel aria-label="Allocation" className="flex flex-col gap-2">
          <h2 className="font-display text-base font-semibold tracking-wide">Allocation</h2>
          <div className="flex h-3 w-full overflow-hidden rounded-full bg-panel-strong">
            {slices.map((s, i) => (
              <div
                key={s.label}
                title={`${s.label}: ${formatPercent(s.share * 100, { decimals: 1 })}`}
                style={{
                  width: `${s.share * 100}%`,
                  backgroundColor: "var(--color-primary)",
                  opacity: Math.max(0.25, 1 - i * 0.15),
                }}
                className="h-full border-r border-bg last:border-r-0"
              />
            ))}
          </div>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {slices
              .filter((s) => s.labelled)
              .map((s) => (
                <li key={s.label}>
                  {s.label}{" "}
                  <span className="num text-ink-muted">
                    {formatPercent(s.share * 100, { decimals: 1 })}
                  </span>
                </li>
              ))}
          </ul>
        </Panel>
      )}

      <Panel aria-label="Holdings" padded={false} className="overflow-hidden">
        <div className="flex items-center justify-between p-4">
          <h2 className="font-display text-base font-semibold tracking-wide">Holdings</h2>
          {zeroCount > 0 && (
            <button
              type="button"
              aria-pressed={showZero}
              onClick={() => setShowZero((v) => !v)}
              className="text-xs text-ink-muted underline hover:text-ink"
            >
              {showZero ? "Hide" : "Show"} {zeroCount} zero balance{zeroCount === 1 ? "" : "s"}
            </button>
          )}
        </div>
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Holdings table">
          <table className="w-full text-sm sm:min-w-[36rem]">
            <thead className="border-y border-line text-xs text-ink-muted">
              <tr>
                <th scope="col" className="px-4 py-2 text-left font-medium">
                  Token
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Balance
                </th>
                <th scope="col" className="hidden px-4 py-2 text-right font-medium sm:table-cell">
                  Pool price
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Value
                </th>
                <th scope="col" className="hidden px-4 py-2 text-right font-medium sm:table-cell">
                  Share
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-ink-muted">
                    {noneAnswered
                      ? "Couldn't read any chain. Use Retry above."
                      : ok.length === 0
                        ? "Loading…"
                        : "No tokens yet. The faucet has some."}
                  </td>
                </tr>
              )}
              {visible.map((h) => (
                <tr key={`${h.chainId}-${h.symbol}`} className="lift-row border-b border-line/60">
                  <td className="px-4 py-2.5">
                    <span className="flex items-center gap-2">
                      <TokenIcon symbol={h.symbol} size={20} />
                      {h.symbol}
                      {h.isNative && <span className="text-xs text-ink-subtle">native</span>}
                      {multi && (
                        <span className="text-xs text-ink-subtle">{chainLabel(h.chainId)}</span>
                      )}
                    </span>
                  </td>
                  <td className="num px-4 py-2.5 text-right">
                    {formatTokenAmount(h.balance, h.decimals)}
                  </td>
                  <td className="num hidden px-4 py-2.5 text-right sm:table-cell">
                    {h.price !== undefined ? formatUsd(h.price) : "—"}
                  </td>
                  <td className="num px-4 py-2.5 text-right">{usd(h.value)}</td>
                  <td className="num hidden px-4 py-2.5 text-right sm:table-cell">
                    {formatPercent(share(h.value) * 100, { decimals: 1 })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel aria-label="LP positions" className="flex flex-col gap-3">
        <h2 className="font-display text-base font-semibold tracking-wide">LP positions</h2>
        {positions.length === 0 ? (
          <p className="text-sm text-ink-muted">
            {noneAnswered
              ? "Unknown: no chain answered."
              : ok.length === 0
                ? "Loading…"
                : "No liquidity positions."}
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {positions.map((x) => {
              const d0 = decimalsOf(holdings, x.chainId, x.symbol0);
              const d1 = decimalsOf(holdings, x.chainId, x.symbol1);
              const reward = holdings.find((h) => h.chainId === x.chainId && h.symbol === "AETH");
              return (
                <li
                  key={`${x.chainId}-${x.pair}`}
                  className="lift flex flex-wrap items-start justify-between gap-x-3 gap-y-1 rounded-xl border border-line px-3 py-2 text-sm"
                >
                  <div>
                    <p className="flex items-center gap-2 font-medium">
                      <TokenIcon symbol={x.symbol0} size={18} />
                      <TokenIcon symbol={x.symbol1} size={18} />
                      {x.label}
                      {multi && (
                        <span className="text-xs text-ink-subtle">{chainLabel(x.chainId)}</span>
                      )}
                    </p>
                    <p className="num text-xs text-ink-muted">
                      {formatTokenAmount(x.pooled0, d0)} {x.symbol0} +{" "}
                      {formatTokenAmount(x.pooled1, d1)} {x.symbol1}
                    </p>
                    <p className="text-xs text-ink-muted">
                      Wallet <span className="num">{usd(x.walletValue)}</span> · Staked{" "}
                      <span className="num">{usd(x.stakedValue)}</span>
                    </p>
                  </div>
                  {/* Phones: one row under the details (value left, pending right), not a
                      ragged right-aligned block. */}
                  <div className="flex w-full items-baseline justify-between gap-3 sm:block sm:w-auto sm:text-right">
                    <p className="num">{usd(x.value)}</p>
                    <p className="text-xs text-ink-muted">
                      Pending{" "}
                      <span className="num">
                        {formatTokenAmount(x.pending, reward?.decimals ?? 18)}
                      </span>{" "}
                      AETH
                      {x.pendingValue !== undefined && x.pending > 0n && (
                        <> ({formatUsd(x.pendingValue)})</>
                      )}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      <ActivityPanel account={address} />
    </div>
  );
}

function decimalsOf(
  holdings: readonly { chainId: number; symbol: string; decimals: number }[],
  chainId: number,
  symbol: string,
): number {
  return holdings.find((h) => h.chainId === chainId && h.symbol === symbol)?.decimals ?? 18;
}
