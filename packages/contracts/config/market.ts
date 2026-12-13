/**
 * Market prices (phase 13): where each token's "real" USD price comes from, the keeper's
 * account per chain, and the feed-answer check shared by the price keeper (packages/keeper) and
 * the web app's market-price display. Browser-safe: no Node imports, no process.env.
 *
 * Sources:
 *   - chainlink: a Chainlink USD feed listed in chains.ts `priceFeeds` (decimals read from the
 *     feed). WBTC → BTC/USD, LINK → LINK/USD, the wrapped native → its native asset's feed.
 *   - peg: USDC, USDT, DAI are $1.00 by definition. USDC is also the pools' numeraire.
 *   - synthetic: AETH, the farm's reward token, has no market anywhere. Its "market" price is a
 *     number we chose (the deploy's seed price); the keeper holds AETH pools to it and the UI
 *     labels it synthetic.
 */
import type { FeedAsset } from "./chains";

export type MarketSource =
  | { readonly kind: "chainlink"; readonly asset: FeedAsset }
  | { readonly kind: "peg"; readonly usd: string }
  | { readonly kind: "synthetic"; readonly usd: string };

export const MARKET = {
  /** A feed answer older than this (by the chain's clock) is rejected: no price at all. */
  stalenessSec: 2 * 60 * 60,
  /** The keeper leaves a pool alone while |pool / market − 1| is at most this, in percent. */
  deadbandPct: 0.5,
} as const;

/** Token symbol → market source. The wrapped native is resolved per chain (marketSourceFor). */
export const TOKEN_MARKET: Readonly<Record<string, MarketSource>> = {
  USDC: { kind: "peg", usd: "1" },
  USDT: { kind: "peg", usd: "1" },
  DAI: { kind: "peg", usd: "1" },
  WBTC: { kind: "chainlink", asset: "BTC" },
  LINK: { kind: "chainlink", asset: "LINK" },
  // Synthetic: no real AETH market exists. Same as the deploy's seed price (config/deploy.ts).
  AETH: { kind: "synthetic", usd: "2.5" },
};

/** Native symbols with a Chainlink feed asset of the same name. */
const NATIVE_FEED: Readonly<Record<string, FeedAsset>> = { ETH: "ETH" };

export function marketSourceFor(
  token: { readonly symbol: string; readonly role: string },
  nativeSymbol: string,
): MarketSource | undefined {
  if (token.role === "wrappedNative") {
    const asset = NATIVE_FEED[nativeSymbol];
    return asset ? { kind: "chainlink", asset } : undefined;
  }
  return TOKEN_MARKET[token.symbol];
}

/**
 * The keeper's account per chain: a public address, so the UI can tell keeper swaps apart
 * ("last rebalanced"). Its key is KEEPER_PRIVATE_KEY in .env / a repository secret, never the
 * deployer's. Local = Hardhat dev account #19 (integration tests use #0–#9).
 */
export const KEEPER_ADDRESSES: Readonly<Record<number, `0x${string}` | undefined>> = {
  31337: "0x8626f6940E2eb28930eFb4CeF49B2d1F2C9C1199",
  11155111: "0x51D68997844575Ba1fb31193bdF513B85542dfb5",
};

/** One feed read: latestRoundData's answer and updatedAt, plus the feed's own decimals. */
export interface FeedRound {
  readonly answer: bigint;
  readonly updatedAt: bigint;
  readonly decimals: number;
}

export type FeedCheck =
  | { readonly ok: true; readonly usd18: bigint; readonly ageSec: number }
  | { readonly ok: false; readonly reason: string };

/**
 * Accepts a feed answer only if it is positive, from a completed round and no older than
 * `stalenessSec` at `nowSec` (the chain's latest block time). Returns the USD price as an
 * 18-decimal fixed-point bigint. Anything else is rejected with a reason: a wrong number is
 * worse than none.
 */
export function checkFeedRound(
  round: FeedRound,
  nowSec: number,
  stalenessSec: number = MARKET.stalenessSec,
): FeedCheck {
  if (round.answer <= 0n) return { ok: false, reason: `non-positive answer ${round.answer}` };
  if (round.updatedAt === 0n) return { ok: false, reason: "round not complete (updatedAt 0)" };
  const ageSec = nowSec - Number(round.updatedAt);
  if (ageSec > stalenessSec) {
    return { ok: false, reason: `stale: updated ${ageSec} s ago (limit ${stalenessSec} s)` };
  }
  if (round.decimals < 0 || round.decimals > 36) {
    return { ok: false, reason: `unexpected decimals ${round.decimals}` };
  }
  const usd18 =
    round.decimals <= 18
      ? round.answer * 10n ** BigInt(18 - round.decimals)
      : round.answer / 10n ** BigInt(round.decimals - 18);
  return { ok: true, usd18, ageSec: Math.max(0, ageSec) };
}
