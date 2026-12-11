import { describe, expect, it } from "vitest";
import { formatAmountForInput, parseAmount, sanitizeAmountInput } from "./amount";

describe("amount input", () => {
  it("sanitises keystrokes and caps decimals", () => {
    expect(sanitizeAmountInput("1,5", 6)).toBe("1.5");
    expect(sanitizeAmountInput("1.1234567", 6)).toBeNull();
    expect(sanitizeAmountInput("abc", 6)).toBeNull();
    expect(sanitizeAmountInput("", 6)).toBe("");
  });
  it("parses to raw units; empty/zero/malformed are undefined", () => {
    expect(parseAmount("1.5", 6)).toBe(1_500_000n);
    expect(parseAmount(".5", 18)).toBe(5n * 10n ** 17n);
    expect(parseAmount("0", 18)).toBeUndefined();
    expect(parseAmount("1.", 18)).toBe(10n ** 18n);
    expect(parseAmount("1.2.3", 18)).toBeUndefined();
  });
  it("formats for an input field, rounding down", () => {
    expect(formatAmountForInput(1_999_999_999n, 9, 2)).toBe("1.99");
    expect(formatAmountForInput(10n ** 18n, 18)).toBe("1");
  });
});
