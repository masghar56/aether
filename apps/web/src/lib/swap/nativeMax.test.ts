import { describe, expect, it } from "vitest";
import { FALLBACK_NATIVE_RESERVE, maxNativeSpend, NATIVE_RESERVE_GAS } from "./nativeMax";

const E18 = 10n ** 18n;
const GWEI = 10n ** 9n;

describe("maxNativeSpend", () => {
  it("leaves gas price × 400k gas behind", () => {
    const { amount, reserve } = maxNativeSpend(1n * E18, 2n * GWEI);
    expect(reserve).toBe(2n * GWEI * NATIVE_RESERVE_GAS); // 0.0008 ETH
    expect(amount).toBe(1n * E18 - reserve);
  });
  it("falls back to a flat reserve without a gas price", () => {
    expect(maxNativeSpend(1n * E18, undefined).reserve).toBe(FALLBACK_NATIVE_RESERVE);
    expect(maxNativeSpend(1n * E18, 0n).reserve).toBe(FALLBACK_NATIVE_RESERVE);
  });
  it("never goes negative when the balance can't cover the reserve", () => {
    expect(maxNativeSpend(1000n, 2n * GWEI).amount).toBe(0n);
  });
});
