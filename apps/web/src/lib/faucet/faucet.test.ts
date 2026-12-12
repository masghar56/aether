import { describe, expect, it, vi } from "vitest";
import { describeCooldown, describeSwapError } from "@/lib/swap/errors";
import {
  capBlocksClaim,
  claimAllInSequence,
  cooldownProgress,
  describeClaimAll,
  formatCountdown,
  getClaimButtonState,
  nearCap,
  secondsUntil,
} from "./faucet";

const E6 = 10n ** 6n;
const ok = { kind: "ok" } as const;
const ready = {
  connected: true,
  chain: ok,
  readyAt: 0n,
  chainNowSec: 1_000_000,
  totalSupply: 5_000n * E6,
  maxSupply: 1_000_000_000n * E6,
  faucetAmount: 1_000n * E6,
  busy: "idle" as const,
};

describe("countdown", () => {
  it("formats hh:mm:ss, zero-padded, rounding up", () => {
    expect(formatCountdown(0)).toBe("00:00:00");
    expect(formatCountdown(59)).toBe("00:00:59");
    expect(formatCountdown(61)).toBe("00:01:01");
    expect(formatCountdown(12 * 3600)).toBe("12:00:00");
    expect(formatCountdown(3 * 3600 + 25 * 60 + 7)).toBe("03:25:07");
    expect(formatCountdown(0.2)).toBe("00:00:01"); // never shows zero before it's ready
    expect(formatCountdown(-5)).toBe("00:00:00");
  });

  it("measures against the chain clock and fills the ring toward ready", () => {
    expect(secondsUntil(0n, 123)).toBe(0);
    expect(secondsUntil(1000n, 400)).toBe(600);
    expect(secondsUntil(1000n, 2000)).toBe(0);
    expect(cooldownProgress(0n, 0)).toBe(1);
    expect(cooldownProgress(BigInt(6 * 3600), 0)).toBeCloseTo(0.5);
  });
});

describe("claim button", () => {
  it("readyAt gates the button and it re-enables itself at zero", () => {
    const readyAt = BigInt(ready.chainNowSec + 90);
    const cooling = getClaimButtonState({ ...ready, readyAt });
    expect(cooling).toMatchObject({ disabled: true, label: "Ready in 00:01:30" });
    // Same read, clock moved past readyAt: enabled with no refetch.
    expect(getClaimButtonState({ ...ready, readyAt, chainNowSec: ready.chainNowSec + 90 })).toEqual(
      {
        label: "Claim 1,000",
        disabled: false,
        action: "claim",
      },
    );
  });

  it("is disabled with a reason when a claim would exceed MAX_SUPPLY", () => {
    const atCap = getClaimButtonState({ ...ready, totalSupply: ready.maxSupply - 999n * E6 });
    expect(atCap.disabled).toBe(true);
    expect(atCap.label).toBe("Supply cap reached");
    expect(atCap.reason).toMatch(/supply cap/);
    expect(
      capBlocksClaim({
        totalSupply: ready.maxSupply - 1_000n * E6,
        maxSupply: ready.maxSupply,
        faucetAmount: 1_000n * E6,
      }),
    ).toBe(false); // exactly one claim left still fits
    expect(
      nearCap({ totalSupply: (ready.maxSupply * 995n) / 1000n, maxSupply: ready.maxSupply }),
    ).toBe(true);
    expect(nearCap({ totalSupply: 0n, maxSupply: ready.maxSupply })).toBe(false);
  });

  it("covers wallet, chain, busy and batch states", () => {
    expect(getClaimButtonState({ ...ready, connected: false }).action).toBe("connect");
    expect(
      getClaimButtonState({ ...ready, chain: { kind: "wrongChain", targetName: "Sepolia" } }),
    ).toMatchObject({ action: "switchChain", label: "Switch to Sepolia" });
    expect(getClaimButtonState({ ...ready, busy: "pending" }).label).toBe("Claiming…");
    expect(getClaimButtonState({ ...ready, readyAt: undefined }).label).toBe("Loading…");
    expect(getClaimButtonState({ ...ready, batchRunning: true }).disabled).toBe(true);
  });
});

describe("claim all", () => {
  it("claims in order, one at a time, and halts on a wallet rejection", async () => {
    const order: string[] = [];
    let inFlight = 0;
    const claim = vi.fn(async (k: string) => {
      inFlight++;
      expect(inFlight).toBe(1); // strictly sequential
      order.push(k);
      await Promise.resolve();
      inFlight--;
      return k === "DAI" ? { ok: false, rejected: true } : { ok: true };
    });
    const progress: string[] = [];
    const report = await claimAllInSequence(["USDC", "USDT", "DAI", "WBTC", "LINK"], claim, (p) =>
      progress.push(`${p.index} of ${p.total}`),
    );
    expect(order).toEqual(["USDC", "USDT", "DAI"]);
    expect(progress).toEqual(["1 of 5", "2 of 5", "3 of 5"]);
    expect(report).toEqual({
      succeeded: ["USDC", "USDT"],
      failed: [],
      rejectedAt: "DAI",
      notAttempted: ["WBTC", "LINK"],
    });
    expect(describeClaimAll(report)).toBe(
      "Claimed USDC, USDT. You declined DAI, so the rest (WBTC, LINK) wasn't sent.",
    );
  });

  it("records a non-rejection failure and carries on", async () => {
    const report = await claimAllInSequence(["A", "B", "C"], async (k) => ({ ok: k !== "B" }));
    expect(report).toEqual({ succeeded: ["A", "C"], failed: ["B"], notAttempted: [] });
    expect(describeClaimAll(report)).toBe("Claimed A, C. B failed.");
  });
});

describe("CooldownActive decoding", () => {
  it("names the ready time from the error's readyAt argument", () => {
    const err = { data: { errorName: "TestToken__CooldownActive", args: [1_800_000_000n] } };
    expect(describeSwapError({ cause: err })).toBe(describeCooldown(1_800_000_000n));
    expect(describeCooldown(1_800_000_000n)).toMatch(/last 12 hours\. It's ready again at /);
  });
});
