/**
 * Display formatting. Token amounts use exact bigint math (no float round-trips); USD, percent
 * and compact numbers take JS numbers, since they're already approximations. All output is
 * en-US so it's stable regardless of the browser locale (numbers render in a tabular mono font).
 */
import { formatUnits } from "viem";

const LOCALE = "en-US";

function groupThousands(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export interface TokenAmountOptions {
  /** Max fraction digits shown. Default: 6, or 2 when |amount| ≥ 1000, 4 when ≥ 1. */
  readonly maxDecimals?: number;
}

/**
 * Formats a raw on-chain amount. Rounds *down* (toward zero): a UI must never show more than
 * the user has. A non-zero amount too small to show becomes "<0.000001"-style.
 */
export function formatTokenAmount(
  raw: bigint,
  decimals: number,
  opts: TokenAmountOptions = {},
): string {
  const negative = raw < 0n;
  const abs = negative ? -raw : raw;
  const full = formatUnits(abs, decimals); // exact decimal string, e.g. "1234.5678"
  const [intPart = "0", fracPart = ""] = full.split(".");
  const intValue = BigInt(intPart);
  const maxDecimals = opts.maxDecimals ?? (intValue >= 1000n ? 2 : intValue >= 1n ? 4 : 6);

  const frac = fracPart.slice(0, maxDecimals).replace(/0+$/, "");
  if (abs > 0n && intValue === 0n && frac === "") {
    const smallest = maxDecimals > 0 ? `0.${"0".repeat(maxDecimals - 1)}1` : "1";
    return `${negative ? ">-" : "<"}${smallest}`;
  }
  const body = groupThousands(intPart) + (frac ? `.${frac}` : "");
  return negative && body !== "0" ? `-${body}` : body;
}

const usdFull = new Intl.NumberFormat(LOCALE, {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const usdCompact = new Intl.NumberFormat(LOCALE, {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 2,
});

/** "$1,234.56"; with compact, "$1.23M". Tiny non-zero values become "<$0.01". */
export function formatUsd(value: number, opts: { compact?: boolean } = {}): string {
  if (!Number.isFinite(value)) return "—";
  if (value !== 0 && Math.abs(value) < 0.01) return value > 0 ? "<$0.01" : ">-$0.01";
  return (opts.compact && Math.abs(value) >= 10_000 ? usdCompact : usdFull).format(value);
}

/**
 * `value` is in percent units: 1.5 → "1.50%". `signed` adds "+" to positive values (price
 * changes). Tiny non-zero values become "<0.01%".
 */
/** Above this an APR is noise from a dust-sized stake; it's shown as a bound, not 13 digits. */
export const APR_DISPLAY_CAP = 1_000_000;

/**
 * An approximate APR (in %): one decimal under 100%, whole numbers with separators above,
 * and "> 1,000,000%" past the cap.
 */
export function formatApr(apr: number): string {
  if (!Number.isFinite(apr)) return "—";
  if (apr > APR_DISPLAY_CAP) return `> ${APR_DISPLAY_CAP.toLocaleString("en-US")}%`;
  if (apr >= 100) return `${Math.round(apr).toLocaleString("en-US")}%`;
  return formatPercent(apr, { decimals: 1 });
}

export function formatPercent(
  value: number,
  opts: { decimals?: number; signed?: boolean } = {},
): string {
  if (!Number.isFinite(value)) return "—";
  const decimals = opts.decimals ?? 2;
  const min = 10 ** -decimals;
  if (value !== 0 && Math.abs(value) < min) {
    return `${value > 0 ? (opts.signed ? "+" : "") + "<" : ">-"}${min.toFixed(decimals)}%`;
  }
  const s = value.toFixed(decimals);
  const sign = opts.signed && value > 0 ? "+" : "";
  return `${sign}${s === `-${(0).toFixed(decimals)}` ? (0).toFixed(decimals) : s}%`;
}

const compact = new Intl.NumberFormat(LOCALE, { notation: "compact", maximumFractionDigits: 2 });
const plain = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 2 });

/** 950 → "950", 1234 → "1.23K", 5_600_000 → "5.6M". */
export function formatCompact(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return (Math.abs(value) < 1000 ? plain : compact).format(value);
}

/** Relative time for activity feeds: "just now", "45s ago", "3m ago", "2h ago", "5d ago", … */
export function formatTimeAgo(time: Date | number, now: Date | number = Date.now()): string {
  const t = typeof time === "number" ? time : time.getTime();
  const n = typeof now === "number" ? now : now.getTime();
  const s = Math.floor((n - t) / 1000);
  if (s < 5) return "just now"; // includes small clock skew into the future
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  const mo = Math.floor(d / 30);
  if (mo < 12) return `${mo}mo ago`;
  return `${Math.floor(d / 365)}y ago`;
}

/** "0x1234…cdef". `lead` counts the "0x". Returns the input unchanged if it's already short. */
export function truncateAddress(address: string, lead = 6, tail = 4): string {
  if (address.length <= lead + tail + 1) return address;
  return `${address.slice(0, lead)}…${address.slice(-tail)}`;
}

/** Gas price in gwei with sensible precision: "12.4", "1.25", "0.0042", "<0.0001". */
export function formatGwei(wei: bigint): string {
  const gwei = Number(formatUnits(wei, 9));
  if (gwei === 0) return "0";
  if (gwei < 0.0001) return "<0.0001";
  if (gwei < 1) return gwei.toPrecision(2).replace(/0+$/, "").replace(/\.$/, "");
  if (gwei < 100) return gwei.toFixed(gwei < 10 ? 2 : 1).replace(/\.?0+$/, "");
  return Math.round(gwei).toString();
}

/** A float in token units back to base units (6 significant decimals are plenty in flight). */
/** For count-up frames. */
export function formatTokenFloat(v: number, decimals: number): string {
  const d = Math.min(decimals, 6);
  const scaled = BigInt(Math.round(Math.max(0, v) * 10 ** d)) * 10n ** BigInt(decimals - d);
  return formatTokenAmount(scaled, decimals);
}
