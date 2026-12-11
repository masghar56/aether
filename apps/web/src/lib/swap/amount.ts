import { formatUnits, parseUnits } from "viem";

/** What the user typed: digits with at most one "." (a leading "." is fine). */
const AMOUNT_RE = /^(\d+\.?\d*|\.\d+)$/;

/** Normalises keyboard input for an amount field; returns null to reject the keystroke. */
export function sanitizeAmountInput(raw: string, decimals: number): string | null {
  const s = raw.replace(/,/g, ".").replace(/\s/g, "");
  if (s === "") return "";
  if (!/^\d*\.?\d*$/.test(s)) return null;
  const frac = s.split(".")[1];
  if (frac !== undefined && frac.length > decimals) return null;
  return s;
}

/**
 * Raw units → a string for an input field: no grouping, at most `maxDecimals` fraction digits,
 * rounded down (never shows more than the quote/balance).
 */
export function formatAmountForInput(raw: bigint, decimals: number, maxDecimals = 8): string {
  const [int = "0", frac = ""] = formatUnits(raw, decimals).split(".");
  const f = frac.slice(0, maxDecimals).replace(/0+$/, "");
  return f ? `${int}.${f}` : int;
}

/** Parses a typed amount into raw units. undefined for empty, malformed or zero input. */
export function parseAmount(input: string, decimals: number): bigint | undefined {
  if (!AMOUNT_RE.test(input)) return undefined;
  const frac = input.split(".")[1];
  if (frac !== undefined && frac.length > decimals) return undefined;
  try {
    const v = parseUnits(input.startsWith(".") ? `0${input}` : input, decimals);
    return v > 0n ? v : undefined;
  } catch {
    return undefined;
  }
}
