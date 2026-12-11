/**
 * Per-chain deploy parameters for scripts/deploy.ts, validated with zod at import time.
 * Chain identity (ids, RPCs, explorers, faucets) lives in ./chains.ts. This file only holds
 * what the deploy *does* on each chain.
 */
import { z } from "zod";
import { parseUnits } from "ethers";
import { CHAINS, LOCAL_CHAIN } from "./chains";

/** Hardhat's chain id, for both the in-process network and `hardhat node` (deploy:local). */
export const LOCAL_CHAIN_ID = LOCAL_CHAIN.id;

/** Placeholder for "this chain's wrapped native token" in PAIRS (WETH, WPOL, WBNB or WAVAX). */
export const WNATIVE = "WNATIVE";

const decimalString = z.string().regex(/^\d+(\.\d+)?$/, "expected a decimal string like '2.5'");

const chainDeploySchema = z.object({
  chainId: z.number().int().positive(),
  name: z.string(),
  nativeSymbol: z.string(),
  wrappedNative: z.object({ name: z.string(), symbol: z.string() }),
  /** USD price used to seed the wrapped-native pairs (testnet fiction, but internally consistent). */
  nativeUsd: decimalString,
  /**
   * Average time between increments of `block.number` *as contracts see it*, in ms. This is what
   * MasterFarm's per-block emission runs on, so it's what rewardPerBlock must be derived from.
   */
  rewardBlockTimeMs: z.number().int().positive(),
  /**
   * Whether the RPC's block numbers match what contracts see, so the deploy script can sample
   * recent blocks and warn if rewardBlockTimeMs is badly off. False on Arbitrum (the RPC reports
   * L2 blocks, contracts see L1 block numbers) and on the local automining node.
   */
  measurableBlockTime: z.boolean(),
  /**
   * Native currency put into EACH wrapped-native pair at seeding (3 such pairs). This is the only
   * part of seeding that costs real money; it comes from a faucet, so keep it small.
   */
  seedNativePerPair: decimalString,
  /**
   * Target ceiling for the whole deploy in native currency (seeding + gas). The dry run checks the
   * expected total against it and prints the break-even gas price if over. It's a planning
   * target, not a hard stop: gas price isn't ours to control.
   */
  nativeBudget: decimalString,
  /** Where to get native gas if the deployer is short. */
  faucets: z.array(z.string()).min(1),
});
export type ChainDeployConfig = z.output<typeof chainDeploySchema>;

const pairSchema = z
  .object({
    base: z.string(),
    quote: z.string(),
    allocPoint: z.number().int().positive(),
    /** USD per side, for token/token pairs (test tokens are free to mint, so depth is cheap). */
    depthUsd: decimalString.optional(),
  })
  .refine((p) => (p.base === WNATIVE || p.quote === WNATIVE) !== (p.depthUsd !== undefined), {
    message:
      "wrapped-native pairs take their depth from seedNativePerPair; other pairs need depthUsd",
  });
export type PairConfig = z.output<typeof pairSchema>;

const farmSchema = z.object({
  /** Target AETH emitted per day across all pools. */
  aethPerDay: decimalString,
  /** How many days of emission the farm is funded for at deploy. */
  budgetDays: z.number().int().positive(),
});

// ──────────────────────────────────────────────────────────────────────────────
// Global parameters (same on every chain)
// ──────────────────────────────────────────────────────────────────────────────

/** Seed prices in USD (quoted in USDC). The wrapped native's price is per chain (nativeUsd). */
export const PRICES_USD = z.record(z.string(), decimalString).parse({
  USDC: "1",
  USDT: "1",
  DAI: "1",
  WBTC: "95000",
  LINK: "18",
  AETH: "2.5",
});

/**
 * Pairs to create and seed, in order. Farm pid = index here (farm.add runs in this order, so
 * append new pairs at the end: inserting would shift every later pid).
 *
 * Depth follows cost. Test tokens are free to mint (owner mint; only gas), so token/token pairs
 * are deep, $500k–$1M per side. The wrapped-native side is real testnet currency from a faucet,
 * so those pairs get only seedNativePerPair (0.02 ETH ≈ $60/side): shallow, with brutal price
 * impact beyond tiny trades. Prices are unaffected: the reserve *ratio* sets the price, not the
 * depth. The frontend's default swap pair must be a deep token/token one (see CLAUDE.md, phase 7).
 */
export const PAIRS: readonly PairConfig[] = z.array(pairSchema).parse([
  { base: WNATIVE, quote: "USDC", allocPoint: 40 },
  { base: WNATIVE, quote: "AETH", allocPoint: 30 },
  { base: "USDC", quote: "USDT", allocPoint: 10, depthUsd: "1000000" },
  { base: "USDC", quote: "DAI", allocPoint: 10, depthUsd: "1000000" },
  { base: "WBTC", quote: "USDC", allocPoint: 20, depthUsd: "1000000" },
  { base: "LINK", quote: WNATIVE, allocPoint: 10 },
  // A deep quote route for the reward token, independent of the shallow WETH/AETH pool.
  { base: "AETH", quote: "USDC", allocPoint: 30, depthUsd: "500000" },
]);

export const FARM = farmSchema.parse({ aethPerDay: "20000", budgetDays: 30 });

// ──────────────────────────────────────────────────────────────────────────────
// Per-chain parameters
//
// rewardPerBlock = aethPerDay × blockTime / 86 400 s, with blockTime = how often block.number
// (as contracts see it) increments. At 20 000 AETH/day:
//
//   Sepolia            12 s     20 000 × 12   / 86 400 = 2.7777… AETH/block
//   Base Sepolia        2 s     20 000 × 2    / 86 400 = 0.4629… AETH/block
//   OP Sepolia          2 s     same as Base           = 0.4629…
//   Polygon Amoy        2 s     same                   = 0.4629…
//   Avalanche Fuji     ~2 s     same (Fuji makes blocks on demand, so it varies; the deploy
//                                    script samples recent blocks and warns if far off)
//   BSC Testnet      0.75 s     20 000 × 0.75 / 86 400 = 0.1736… AETH/block
//                                    (BSC has cut block time 3 s → 1.5 s → 0.75 s since 2025)
//   Arbitrum Sepolia   12 s  ← NOT the ~0.25 s L2 block time. Inside the EVM, Arbitrum's
//                              block.number returns an *estimate of the L1 (Sepolia) block
//                              number*, which advances every ~12 s. Using 0.25 s would make
//                              rewardPerBlock 48× too small:
//                              20 000 × 0.25 / 86 400 = 0.0578…, emitted only every 12 s,
//                              about 417 AETH/day instead of 20 000. So it's 2.7777…, like Sepolia.
//
// Integer division truncates below 1 wei per block, which is negligible.
//
// The farm's startBlock is 0 on every chain (rewards start at each pool's `add`).
// BLOCK SPACE: MasterFarm.startBlock is compared with the EVM's `block.number`, which on Arbitrum
// is the L1 block number. It is NOT the same space as the deployment file's `logScanFromBlock`
// (an RPC/L2 block number). A startBlock taken from the RPC would be an L2 number on Arbitrum,
// ~100M+, which the L1-based block.number wouldn't reach for decades.
// ──────────────────────────────────────────────────────────────────────────────

// ETH chains, total native requirement = seeding + gas:
//   seeding: 3 wrapped-native pairs × 0.02 ETH                       = 0.06 ETH
//   gas:     measured 27.47M on a full local deploy (49 txs, 7 pairs)
//   0.06 + 27.47M × p ≤ 0.1  ⇔  p ≤ 0.04 / 27.47M = 1.46 gwei actually paid
// The dry run is more conservative: it prices its per-step estimate (29.7M) at eth_gasPrice
// + 30%, so it reports "within budget" up to ~1.04 gwei and warns above that, printing the
// break-even price. Sepolia fees vary a lot (check before deploying); the L2s are usually far
// below 1 gwei.
const ETH = {
  nativeUsd: "3000",
  wrappedNative: { name: "Wrapped Ether", symbol: "WETH" },
  seedNativePerPair: "0.02",
  nativeBudget: "0.1",
};

export const CHAIN_DEPLOY: Readonly<Record<number, ChainDeployConfig>> = Object.fromEntries(
  [
    {
      ...ETH,
      chainId: LOCAL_CHAIN_ID,
      name: LOCAL_CHAIN.name,
      nativeSymbol: "ETH",
      rewardBlockTimeMs: 12_000, // automine: one block per tx; nominal value only
      measurableBlockTime: false,
      // Same 0.02 as the public ETH chains, so the local dry run shows the real numbers.
      faucets: ["`pnpm contracts node` pre-funds 20 accounts with 10 000 ETH each"],
    },
    {
      ...ETH,
      chainId: CHAINS.sepolia.id,
      rewardBlockTimeMs: 12_000,
      measurableBlockTime: true,
    },
    {
      ...ETH,
      chainId: CHAINS.baseSepolia.id,
      rewardBlockTimeMs: 2_000,
      measurableBlockTime: true,
    },
    {
      ...ETH,
      chainId: CHAINS.arbitrumSepolia.id,
      rewardBlockTimeMs: 12_000, // L1 block cadence; see the comment above
      measurableBlockTime: false,
    },
    {
      ...ETH,
      chainId: CHAINS.optimismSepolia.id,
      rewardBlockTimeMs: 2_000,
      measurableBlockTime: true,
    },
    {
      chainId: CHAINS.polygonAmoy.id,
      nativeUsd: "0.25",
      wrappedNative: { name: "Wrapped POL", symbol: "WPOL" },
      rewardBlockTimeMs: 2_000,
      measurableBlockTime: true,
      // Amoy faucets drip small amounts; check the current drip before deploying.
      seedNativePerPair: "0.5",
      nativeBudget: "3",
    },
    {
      chainId: CHAINS.bscTestnet.id,
      nativeUsd: "650",
      wrappedNative: { name: "Wrapped BNB", symbol: "WBNB" },
      rewardBlockTimeMs: 750,
      measurableBlockTime: true,
      seedNativePerPair: "0.02",
      nativeBudget: "0.2",
    },
    {
      chainId: CHAINS.avalancheFuji.id,
      nativeUsd: "25",
      wrappedNative: { name: "Wrapped AVAX", symbol: "WAVAX" },
      rewardBlockTimeMs: 2_000,
      measurableBlockTime: true,
      seedNativePerPair: "0.1",
      nativeBudget: "1",
    },
  ].map((c) => {
    // Fill in identity fields from chains.ts (the single source of chain data).
    const chain = Object.values(CHAINS).find((x) => x.id === c.chainId);
    const full = chainDeploySchema.parse({
      name: chain?.name,
      nativeSymbol: chain?.nativeCurrency.symbol,
      faucets: chain?.faucets,
      ...c,
    });
    return [full.chainId, full];
  }),
);

export function getChainDeployConfig(chainId: number): ChainDeployConfig {
  const cfg = CHAIN_DEPLOY[chainId];
  if (!cfg) {
    throw new Error(
      `No deploy config for chain ${chainId}. Supported: ${Object.keys(CHAIN_DEPLOY).join(", ")}`,
    );
  }
  return cfg;
}

// ──────────────────────────────────────────────────────────────────────────────
// Derived values (exact bigint arithmetic, no floats)
// ──────────────────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000n;

/** AETH (wei) per block = aethPerDay × blockTime / 1 day. */
export function rewardPerBlock(cfg: ChainDeployConfig): bigint {
  return (parseUnits(FARM.aethPerDay, 18) * BigInt(cfg.rewardBlockTimeMs)) / DAY_MS;
}

/** AETH (wei) minted to the farm at deploy. */
export function farmBudget(): bigint {
  return parseUnits(FARM.aethPerDay, 18) * BigInt(FARM.budgetDays);
}

/** Price of `symbol` in USD as an 18-decimal fixed-point bigint. */
export function priceUsd(symbol: string, cfg: ChainDeployConfig): bigint {
  const p = symbol === WNATIVE ? cfg.nativeUsd : PRICES_USD[symbol];
  if (p === undefined) throw new Error(`No seed price for ${symbol}`);
  return parseUnits(p, 18);
}

/** Raw token units of `symbol` worth `usd18` (an 18-dec USD amount). */
export function unitsForUsd(
  usd18: bigint,
  symbol: string,
  decimals: number,
  cfg: ChainDeployConfig,
): bigint {
  return (usd18 * 10n ** BigInt(decimals)) / priceUsd(symbol, cfg);
}

/** Seed amounts for a pair: [base units, quote units]. */
export function seedAmounts(
  pair: PairConfig,
  decimalsOf: (symbol: string) => number,
  cfg: ChainDeployConfig,
): [bigint, bigint] {
  const usdPerSide = depthUsdPerSide(pair, cfg);
  return [
    unitsForUsd(usdPerSide, pair.base, decimalsOf(pair.base), cfg),
    unitsForUsd(usdPerSide, pair.quote, decimalsOf(pair.quote), cfg),
  ];
}

/** USD per side a pair is seeded with (18-dec fixed point). */
export function depthUsdPerSide(pair: PairConfig, cfg: ChainDeployConfig): bigint {
  return pair.depthUsd !== undefined
    ? parseUnits(pair.depthUsd, 18)
    : (parseUnits(cfg.seedNativePerPair, 18) * priceUsd(WNATIVE, cfg)) / 10n ** 18n;
}

/** Trade size the shallow-pool check uses: $100 notional ("a 100-unit trade", in USD). */
export const IMPACT_PROBE_USD = 100;
/** Warn when that trade would move the pool's price by more than this. */
export const IMPACT_WARN_PCT = 5;

/**
 * Percentage move of a pool's spot price caused by selling `tradeUsd` into one side of a
 * balanced pool holding `depthUsd` per side (with the 0.30% fee). Floats are fine here: it only
 * feeds a warning. Same formula as the pair: Δy = 0.997·Δx·y / (x + 0.997·Δx).
 */
export function priceMovePct(depthUsd: number, tradeUsd: number): number {
  const x = depthUsd;
  const y = depthUsd;
  const dxFee = tradeUsd * 0.997;
  const dy = (dxFee * y) / (x + dxFee);
  const before = y / x;
  const after = (y - dy) / (x + tradeUsd);
  return ((before - after) / before) * 100;
}

/** "WETH/USDC"-style label with the chain's wrapped-native symbol substituted. */
export function pairLabel(pair: PairConfig, cfg: ChainDeployConfig): string {
  const sym = (s: string) => (s === WNATIVE ? cfg.wrappedNative.symbol : s);
  return `${sym(pair.base)}/${sym(pair.quote)}`;
}
