/**
 * Per-chain deploy parameters for scripts/deploy.ts, validated with zod at import time.
 * Chain identity (ids, RPCs, explorers, faucets) lives in ./chains.ts. This file only holds
 * what the deploy *does* on each chain.
 */
import { z } from "zod";
import { parseUnits } from "ethers";
import { CHAINS } from "./chains";

/** Hardhat's chain id, for both the in-process network and `hardhat node` (deploy:local). */
export const LOCAL_CHAIN_ID = 31337;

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
  /** Native currency put into EACH wrapped-native pair at seeding (3 such pairs). */
  seedNativePerPair: decimalString,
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
 * Pairs to create and seed, in order. Farm pid = index here (farm.add runs in this order).
 *
 * Depth: token/token pairs are seeded deep, because test tokens are free (owner mint) and a 1%
 * trade on $250k/side = $2.5k, enough to visibly move the chart. Wrapped-native pairs are limited
 * by testnet faucets, so they're shallow (seedNativePerPair), and their 1% trades are tiny in USD.
 * That's fine: price impact is a percentage, so the charts look the same.
 */
export const PAIRS: readonly PairConfig[] = z.array(pairSchema).parse([
  { base: WNATIVE, quote: "USDC", allocPoint: 40 },
  { base: WNATIVE, quote: "AETH", allocPoint: 30 },
  { base: "USDC", quote: "USDT", allocPoint: 10, depthUsd: "250000" },
  { base: "USDC", quote: "DAI", allocPoint: 10, depthUsd: "250000" },
  { base: "WBTC", quote: "USDC", allocPoint: 20, depthUsd: "500000" },
  { base: "LINK", quote: WNATIVE, allocPoint: 10 },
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
// The farm's startBlock is 0 on every chain (rewards start at each pool's `add`). A startBlock
// taken from the RPC would be an L2 number on Arbitrum, ~100M+, which the L1-based block.number
// wouldn't reach for decades.
// ──────────────────────────────────────────────────────────────────────────────

const ETH = { nativeUsd: "3000", wrappedNative: { name: "Wrapped Ether", symbol: "WETH" } };

export const CHAIN_DEPLOY: Readonly<Record<number, ChainDeployConfig>> = Object.fromEntries(
  [
    {
      ...ETH,
      chainId: LOCAL_CHAIN_ID,
      name: "Hardhat (local)",
      nativeSymbol: "ETH",
      rewardBlockTimeMs: 12_000, // automine: one block per tx; nominal value only
      measurableBlockTime: false,
      seedNativePerPair: "10",
      faucets: ["`pnpm contracts node` pre-funds 20 accounts with 10 000 ETH each"],
    },
    {
      ...ETH,
      chainId: CHAINS.sepolia.id,
      rewardBlockTimeMs: 12_000,
      measurableBlockTime: true,
      seedNativePerPair: "0.05",
    },
    {
      ...ETH,
      chainId: CHAINS.baseSepolia.id,
      rewardBlockTimeMs: 2_000,
      measurableBlockTime: true,
      seedNativePerPair: "0.02",
    },
    {
      ...ETH,
      chainId: CHAINS.arbitrumSepolia.id,
      rewardBlockTimeMs: 12_000, // L1 block cadence; see the comment above
      measurableBlockTime: false,
      seedNativePerPair: "0.02",
    },
    {
      ...ETH,
      chainId: CHAINS.optimismSepolia.id,
      rewardBlockTimeMs: 2_000,
      measurableBlockTime: true,
      seedNativePerPair: "0.02",
    },
    {
      chainId: CHAINS.polygonAmoy.id,
      nativeUsd: "0.25",
      wrappedNative: { name: "Wrapped POL", symbol: "WPOL" },
      rewardBlockTimeMs: 2_000,
      measurableBlockTime: true,
      seedNativePerPair: "2",
    },
    {
      chainId: CHAINS.bscTestnet.id,
      nativeUsd: "650",
      wrappedNative: { name: "Wrapped BNB", symbol: "WBNB" },
      rewardBlockTimeMs: 750,
      measurableBlockTime: true,
      seedNativePerPair: "0.05",
    },
    {
      chainId: CHAINS.avalancheFuji.id,
      nativeUsd: "25",
      wrappedNative: { name: "Wrapped AVAX", symbol: "WAVAX" },
      rewardBlockTimeMs: 2_000,
      measurableBlockTime: true,
      seedNativePerPair: "0.5",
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
  let usdPerSide: bigint;
  if (pair.depthUsd !== undefined) {
    usdPerSide = parseUnits(pair.depthUsd, 18);
  } else {
    // Wrapped-native pair: depth set by seedNativePerPair.
    usdPerSide = (parseUnits(cfg.seedNativePerPair, 18) * priceUsd(WNATIVE, cfg)) / 10n ** 18n;
  }
  return [
    unitsForUsd(usdPerSide, pair.base, decimalsOf(pair.base), cfg),
    unitsForUsd(usdPerSide, pair.quote, decimalsOf(pair.quote), cfg),
  ];
}

/** "WETH/USDC"-style label with the chain's wrapped-native symbol substituted. */
export function pairLabel(pair: PairConfig, cfg: ChainDeployConfig): string {
  const sym = (s: string) => (s === WNATIVE ? cfg.wrappedNative.symbol : s);
  return `${sym(pair.base)}/${sym(pair.quote)}`;
}
