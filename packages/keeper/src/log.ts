/**
 * Keeper output: a human table per cycle, and one JSON line per event (every trade, every skip
 * with its reason, warnings, errors) so a log collector or `grep '"event":"skip"'` can use them.
 * BigInts are written as strings. URLs never appear (an RPC URL may carry an API key).
 */
import { formatUnits } from "viem";
import type { CyclePlan } from "./plan";

export interface Logger {
  event(name: string, data?: Record<string, unknown>): void;
  line(text: string): void;
}

export function consoleLogger(write: (s: string) => void = (s) => console.log(s)): Logger {
  return {
    event: (name, data = {}) =>
      write(
        JSON.stringify({ t: new Date().toISOString(), event: name, ...data }, (_k, v: unknown) =>
          typeof v === "bigint" ? v.toString() : v,
        ),
      ),
    line: write,
  };
}

/** Collects events in memory (tests). */
export function memoryLogger(): Logger & {
  events: { name: string; data: Record<string, unknown> }[];
  lines: string[];
} {
  const events: { name: string; data: Record<string, unknown> }[] = [];
  const lines: string[] = [];
  return {
    events,
    lines,
    event: (name, data = {}) => events.push({ name, data }),
    line: (t) => lines.push(t),
  };
}

const fmt = (n: number | undefined, digits = 6) =>
  n === undefined ? "—" : n.toPrecision(digits).replace(/\.?0+$/, "");

/** pool | pool price | market price | deviation | planned action */
export function planTable(plan: CyclePlan): string {
  const rows = plan.pools.map((p) => {
    const a = p.action;
    const action =
      a.kind === "trade"
        ? `sell ${formatUnits(a.amountIn, a.sell.decimals)} ${a.sell.symbol} → ~${formatUnits(
            a.expectedOut,
            a.buy.decimals,
          )} ${a.buy.symbol} ($${a.tradeUsd.toFixed(2)})` +
          (a.cappedBy.length ? ` [capped: ${a.cappedBy.join(", ")}]` : "")
        : `skip (${a.code}): ${a.reason}`;
    return [
      p.pool.label,
      `${fmt(p.poolPrice)} ${p.quote}`,
      p.marketPrice === undefined ? "—" : `${fmt(p.marketPrice)} ${p.quote}`,
      p.deviationPct === undefined
        ? "—"
        : `${p.deviationPct >= 0 ? "+" : ""}${p.deviationPct.toFixed(3)}%`,
      action,
    ];
  });
  const head = ["pool", "pool price", "market price", "deviation", "planned action"];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
  const fmtRow = (r: string[]) => r.map((c, i) => c.padEnd(widths[i] ?? 0)).join(" | ");
  return [fmtRow(head), widths.map((w) => "-".repeat(w)).join("-|-"), ...rows.map(fmtRow)].join(
    "\n",
  );
}
