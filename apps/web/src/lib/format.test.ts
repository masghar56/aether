import { describe, expect, it } from "vitest";
import {
  formatApr,
  formatCompact,
  formatGwei,
  formatPercent,
  formatTimeAgo,
  formatTokenAmount,
  formatUsd,
  truncateAddress,
} from "./format";

describe("formatTokenAmount", () => {
  it("formats by decimals with exact bigint math", () => {
    expect(formatTokenAmount(1_500_000n, 6)).toBe("1.5");
    expect(formatTokenAmount(10n ** 18n, 18)).toBe("1");
    expect(formatTokenAmount(123_456_789n, 8)).toBe("1.2345");
    // Beyond float precision: 2^64 + 1 wei must not round.
    expect(formatTokenAmount(18_446_744_073_709_551_617n, 0)).toBe("18,446,744,073,709,551,617");
  });

  it("groups thousands and adapts precision to magnitude", () => {
    expect(formatTokenAmount(1_234_567_891_234n, 6)).toBe("1,234,567.89");
    expect(formatTokenAmount(12_345_678n, 6)).toBe("12.3456");
    expect(formatTokenAmount(1_234n, 6)).toBe("0.001234");
  });

  it("rounds down, never up", () => {
    expect(formatTokenAmount(1_999_999n, 6, { maxDecimals: 2 })).toBe("1.99");
    expect(formatTokenAmount(999_999_999n, 6)).toBe("999.9999");
  });

  it("trims trailing zeros and handles zero", () => {
    expect(formatTokenAmount(1_100_000n, 6)).toBe("1.1");
    expect(formatTokenAmount(0n, 18)).toBe("0");
  });

  it("shows dust as '<smallest'", () => {
    expect(formatTokenAmount(1n, 18)).toBe("<0.000001");
    expect(formatTokenAmount(1n, 18, { maxDecimals: 2 })).toBe("<0.01");
    expect(formatTokenAmount(-1n, 18)).toBe(">-0.000001");
  });

  it("handles negative amounts", () => {
    expect(formatTokenAmount(-2_500_000n, 6)).toBe("-2.5");
  });

  it("works with 0 decimals and respects maxDecimals 0", () => {
    expect(formatTokenAmount(42n, 0)).toBe("42");
    expect(formatTokenAmount(1_999_999n, 6, { maxDecimals: 0 })).toBe("1");
  });
});

describe("formatUsd", () => {
  it("formats dollars with two decimals", () => {
    expect(formatUsd(1234.567)).toBe("$1,234.57");
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(-12.5)).toBe("-$12.50");
  });
  it("compacts large values on request", () => {
    expect(formatUsd(1_234_567, { compact: true })).toBe("$1.23M");
    expect(formatUsd(9_999, { compact: true })).toBe("$9,999.00");
  });
  it("shows tiny values and non-finite input honestly", () => {
    expect(formatUsd(0.004)).toBe("<$0.01");
    expect(formatUsd(-0.004)).toBe(">-$0.01");
    expect(formatUsd(Number.NaN)).toBe("—");
  });
});

describe("formatPercent", () => {
  it("takes percent units", () => {
    expect(formatPercent(1.5)).toBe("1.50%");
    expect(formatPercent(12.345, { decimals: 1 })).toBe("12.3%");
  });
  it("signs changes on request", () => {
    expect(formatPercent(3.2, { signed: true })).toBe("+3.20%");
    expect(formatPercent(-3.2, { signed: true })).toBe("-3.20%");
    expect(formatPercent(0, { signed: true })).toBe("0.00%");
  });
  it("shows tiny values as bounds, and never '-0.00%'", () => {
    expect(formatPercent(0.001)).toBe("<0.01%");
    expect(formatPercent(0.001, { signed: true })).toBe("+<0.01%");
    expect(formatPercent(-0.001)).toBe(">-0.01%");
    expect(formatPercent(-0.004, { decimals: 1 })).toBe(">-0.1%");
    expect(formatPercent(Number.POSITIVE_INFINITY)).toBe("—");
  });
});

describe("formatCompact", () => {
  it("compacts thousands, millions, billions", () => {
    expect(formatCompact(950)).toBe("950");
    expect(formatCompact(12.345)).toBe("12.35");
    expect(formatCompact(1234)).toBe("1.23K");
    expect(formatCompact(5_600_000)).toBe("5.6M");
    expect(formatCompact(7_000_000_000)).toBe("7B");
    expect(formatCompact(-2500)).toBe("-2.5K");
  });
});

describe("formatTimeAgo", () => {
  const now = Date.UTC(2026, 11, 11, 12, 0, 0);
  const ago = (ms: number) => formatTimeAgo(now - ms, now);
  it("covers each unit", () => {
    expect(ago(2_000)).toBe("just now");
    expect(ago(45_000)).toBe("45s ago");
    expect(ago(3 * 60_000)).toBe("3m ago");
    expect(ago(2 * 3_600_000)).toBe("2h ago");
    expect(ago(5 * 86_400_000)).toBe("5d ago");
    expect(ago(65 * 86_400_000)).toBe("2mo ago");
    expect(ago(800 * 86_400_000)).toBe("2y ago");
  });
  it("accepts Dates and treats the future as 'just now'", () => {
    expect(formatTimeAgo(new Date(now - 90_000), new Date(now))).toBe("1m ago");
    expect(ago(-30_000)).toBe("just now");
  });
});

describe("truncateAddress", () => {
  const addr = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
  it("keeps 0x + 4 and the last 4 by default", () => {
    expect(truncateAddress(addr)).toBe("0xf39F…2266");
  });
  it("supports custom lengths and leaves short strings alone", () => {
    expect(truncateAddress(addr, 8, 6)).toBe("0xf39Fd6…b92266");
    expect(truncateAddress("0x1234")).toBe("0x1234");
  });
});

describe("formatGwei", () => {
  it("picks precision by magnitude", () => {
    expect(formatGwei(0n)).toBe("0");
    expect(formatGwei(12_400_000_000n)).toBe("12.4");
    expect(formatGwei(1_250_000_000n)).toBe("1.25");
    expect(formatGwei(4_200_000n)).toBe("0.0042");
    expect(formatGwei(50n)).toBe("<0.0001");
    expect(formatGwei(250_000_000_000n)).toBe("250");
  });
});

describe("formatApr", () => {
  it("one decimal under 100%, grouped integers above, a bound past the cap", () => {
    expect(formatApr(12.345)).toBe("12.3%");
    expect(formatApr(5_918.6)).toBe("5,919%");
    expect(formatApr(2_091_734_869_102)).toBe("> 1,000,000%");
    expect(formatApr(Number.POSITIVE_INFINITY)).toBe("—");
  });
});
