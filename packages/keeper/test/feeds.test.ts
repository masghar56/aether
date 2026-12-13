import { describe, expect, it } from "vitest";
import { checkFeedRound, marketSourceFor, MARKET } from "@aether/contracts/config/market";

const NOW = 1_800_000_000;

describe("checkFeedRound", () => {
  it("accepts a fresh answer and scales it to 18 decimals using the feed's own decimals", () => {
    expect(
      checkFeedRound({ answer: 4_758_838_880_019n, updatedAt: BigInt(NOW - 60), decimals: 8 }, NOW),
    ).toEqual({
      ok: true,
      usd18: 47_588_388_800_190_000_000_000n,
      ageSec: 60,
    });
    expect(
      checkFeedRound({ answer: 2_500_000n, updatedAt: BigInt(NOW), decimals: 6 }, NOW),
    ).toMatchObject({
      ok: true,
      usd18: 25n * 10n ** 17n,
    });
  });

  it("rejects an answer older than the staleness window (default 2 hours)", () => {
    expect(MARKET.stalenessSec).toBe(7200);
    const atLimit = checkFeedRound({ answer: 1n, updatedAt: BigInt(NOW - 7200), decimals: 8 }, NOW);
    expect(atLimit.ok).toBe(true);
    const stale = checkFeedRound({ answer: 1n, updatedAt: BigInt(NOW - 7201), decimals: 8 }, NOW);
    expect(stale).toEqual({ ok: false, reason: "stale: updated 7201 s ago (limit 7200 s)" });
    // A custom window.
    expect(
      checkFeedRound({ answer: 1n, updatedAt: BigInt(NOW - 61), decimals: 8 }, NOW, 60).ok,
    ).toBe(false);
  });

  it("rejects non-positive answers and incomplete rounds", () => {
    expect(checkFeedRound({ answer: 0n, updatedAt: BigInt(NOW), decimals: 8 }, NOW).ok).toBe(false);
    expect(checkFeedRound({ answer: -5n, updatedAt: BigInt(NOW), decimals: 8 }, NOW).ok).toBe(
      false,
    );
    expect(checkFeedRound({ answer: 5n, updatedAt: 0n, decimals: 8 }, NOW).ok).toBe(false);
  });
});

describe("marketSourceFor", () => {
  it("maps tokens to Chainlink feeds, $1 pegs and the synthetic AETH price", () => {
    expect(marketSourceFor({ symbol: "WETH", role: "wrappedNative" }, "ETH")).toEqual({
      kind: "chainlink",
      asset: "ETH",
    });
    expect(marketSourceFor({ symbol: "WPOL", role: "wrappedNative" }, "POL")).toBeUndefined();
    expect(marketSourceFor({ symbol: "WBTC", role: "market" }, "ETH")).toEqual({
      kind: "chainlink",
      asset: "BTC",
    });
    expect(marketSourceFor({ symbol: "DAI", role: "market" }, "ETH")).toEqual({
      kind: "peg",
      usd: "1",
    });
    expect(marketSourceFor({ symbol: "AETH", role: "reward" }, "ETH")).toEqual({
      kind: "synthetic",
      usd: "2.5",
    });
  });
});
