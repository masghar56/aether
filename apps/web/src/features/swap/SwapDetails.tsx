import { useState, type ReactNode } from "react";
import { m } from "framer-motion";
import { formatUnits } from "viem";
import { Icon } from "@/components/ui/Icon";
import { ImpactBar } from "@/components/ui/ImpactBar";
import { TokenIcon } from "@/components/ui/TokenIcon";
import { cn } from "@/lib/cn";
import { formatPercent, formatTokenAmount } from "@/lib/format";
import { impactTier, LP_FEE_PCT } from "@/lib/swap/math";
import type { SwapQuote } from "@/lib/swap/quote";
import { maximumIn, minimumOut } from "@/lib/swap/slippage";
import type { SwapToken } from "@/lib/swap/tokens";
import { MarketPriceRows } from "./MarketPriceRows";

type OkQuote = Extract<SwapQuote, { status: "ok" }>;

export interface GasEstimate {
  readonly cost: bigint;
  readonly symbol: string;
  /** true = heuristic (couldn't simulate yet, e.g. before approval). */
  readonly rough: boolean;
}

const TIER_CLASS = {
  low: "text-ink",
  medium: "text-warning",
  high: "text-negative",
  blocked: "text-negative",
} as const;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

/** Execution rate as a float, for display only. */
function rate(quote: OkQuote, tokenIn: SwapToken, tokenOut: SwapToken, inverted: boolean): number {
  const inUnits = Number(formatUnits(quote.amountIn, tokenIn.decimals));
  const outUnits = Number(formatUnits(quote.amountOut, tokenOut.decimals));
  if (inUnits === 0 || outUnits === 0) return 0;
  return inverted ? inUnits / outUnits : outUnits / inUnits;
}

function formatRate(x: number): string {
  if (x === 0) return "0";
  if (x >= 1000) return x.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return x.toPrecision(6).replace(/\.?0+$/, "");
}

export function SwapDetails(p: {
  quote: OkQuote;
  tokenIn: SwapToken;
  tokenOut: SwapToken;
  slippageBps: number;
  /** Symbols for path addresses, for the route. */
  symbolOf: (address: string) => string;
  gas: GasEstimate | undefined;
}) {
  const { quote, tokenIn, tokenOut, slippageBps } = p;
  const [inverted, setInverted] = useState(false);
  const [base, counter] = inverted ? [tokenOut, tokenIn] : [tokenIn, tokenOut];
  const hops = quote.hops.length;
  // Fee paid across hops, expressed in the input token: amountIn × (1 − 0.997^hops).
  const feeIn = quote.amountIn - (quote.amountIn * 997n ** BigInt(hops)) / 1000n ** BigInt(hops);
  const tier = impactTier(quote.priceImpactPct);
  const routeSymbols = quote.path.map((a, i) =>
    i === 0 && tokenIn.kind === "native"
      ? tokenIn.symbol
      : i === quote.path.length - 1 && tokenOut.kind === "native"
        ? tokenOut.symbol
        : p.symbolOf(a),
  );

  return (
    <dl className="rounded-2xl border border-line bg-panel px-4 py-2 text-sm">
      <Row label="Rate">
        <button
          type="button"
          onClick={() => setInverted((v) => !v)}
          className="inline-flex items-center gap-1.5 hover:text-primary"
          aria-label="Invert the rate"
        >
          <span className="num">
            1 {base.symbol} = {formatRate(rate(quote, tokenIn, tokenOut, inverted))}{" "}
            {counter.symbol}
          </span>
          <Icon name="swap" size={14} className="text-ink-subtle" />
        </button>
      </Row>
      <MarketPriceRows quote={quote} />
      {quote.mode === "exactIn" ? (
        <Row label="Minimum received">
          <span className="num">
            {formatTokenAmount(minimumOut(quote.amountOut, slippageBps), tokenOut.decimals)}{" "}
            {tokenOut.symbol}
          </span>
        </Row>
      ) : (
        <Row label="Maximum sold">
          <span className="num">
            {formatTokenAmount(maximumIn(quote.amountIn, slippageBps), tokenIn.decimals)}{" "}
            {tokenIn.symbol}
          </span>
        </Row>
      )}
      <Row label="Price impact">
        <span className="flex flex-col items-end">
          <span className={cn("num", TIER_CLASS[tier])}>{formatPercent(quote.priceImpactPct)}</span>
          <ImpactBar pct={quote.priceImpactPct} />
        </span>
      </Row>
      <Row label={`LP fee (${LP_FEE_PCT.toFixed(2)}%${hops > 1 ? ` × ${hops} hops` : ""})`}>
        <span className="num">
          {formatTokenAmount(feeIn, tokenIn.decimals)} {tokenIn.symbol}
        </span>
      </Row>
      <Row label="Route">
        {/* Keyed by the route: the line draws in (scaleX) when the route changes, not per block. */}
        <span key={routeSymbols.join(">")} className="relative flex items-center justify-end gap-4">
          <m.span
            aria-hidden="true"
            className="absolute inset-x-3 top-1/2 h-px origin-left bg-linear-to-r from-primary/70 to-secondary/70"
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: 0.26, ease: [0.2, 0.8, 0.2, 1] }}
          />
          {routeSymbols.map((sym, i) => (
            <m.span
              key={`${sym}-${i}`}
              className="relative inline-flex items-center gap-1 rounded-full border border-line bg-bg-raised py-0.5 pr-2 pl-0.5"
              initial={{ opacity: 0, scale: 0.85 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.16, delay: i * 0.06 }}
            >
              {i > 0 && <span className="sr-only">then</span>}
              <TokenIcon symbol={sym} size={16} />
              {sym}
            </m.span>
          ))}
        </span>
      </Row>
      <Row label="Network fee">
        {p.gas ? (
          <span className="num">
            {p.gas.rough ? "~" : "≈ "}
            {formatTokenAmount(p.gas.cost, 18, { maxDecimals: 6 })} {p.gas.symbol}
          </span>
        ) : (
          <span className="text-ink-subtle">—</span>
        )}
      </Row>
    </dl>
  );
}
