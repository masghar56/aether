import { describe, expect, it } from "vitest";
import { maximumIn, minimumOut, validateDeadline, validateSlippage } from "./slippage";

describe("validateSlippage", () => {
  it("accepts normal values silently", () => {
    expect(validateSlippage("0.5")).toEqual({ ok: true, bps: 50, warning: undefined });
    expect(validateSlippage("1")).toEqual({ ok: true, bps: 100, warning: undefined });
    expect(validateSlippage("0.05")).toEqual({ ok: true, bps: 5, warning: undefined });
    expect(validateSlippage("5")).toEqual({ ok: true, bps: 500, warning: undefined });
  });
  it("warns under 0.05% (will likely fail)", () => {
    const r = validateSlippage("0.04");
    expect(r.ok && r.bps).toBe(4);
    expect(r.ok && r.warning).toMatch(/fail/);
  });
  it("warns over 5% (front-running)", () => {
    const r = validateSlippage("5.01");
    expect(r.ok && r.warning).toMatch(/front-run/);
  });
  it("rejects zero, garbage, too-fine and above-50% values", () => {
    expect(validateSlippage("0").ok).toBe(false);
    expect(validateSlippage("").ok).toBe(false);
    expect(validateSlippage("abc").ok).toBe(false);
    expect(validateSlippage("-1").ok).toBe(false);
    expect(validateSlippage("0.001").ok).toBe(false);
    expect(validateSlippage("50.01").ok).toBe(false);
    expect(validateSlippage("50").ok).toBe(true);
  });
});

describe("slippage bounds", () => {
  it("computes minimum received and maximum sold in bps", () => {
    expect(minimumOut(10_000n, 50)).toBe(9_950n);
    expect(maximumIn(10_000n, 50)).toBe(10_050n);
    expect(minimumOut(999n, 100)).toBe(989n); // floors
  });
});

describe("validateDeadline", () => {
  it("accepts whole minutes in range", () => {
    expect(validateDeadline("20")).toEqual({ ok: true, minutes: 20 });
    expect(validateDeadline("0").ok).toBe(false);
    expect(validateDeadline("4321").ok).toBe(false);
    expect(validateDeadline("1.5").ok).toBe(false);
  });
});
