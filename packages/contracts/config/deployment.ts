/**
 * Schema of packages/contracts/deployments/<chainId>.json, the record a deploy leaves behind.
 * The frontend imports `deploymentSchema` / `Deployment` from here (via apps/web/src/generated),
 * so this file must stay free of Node-only imports.
 */
import { z } from "zod";

export const addressSchema = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/, "expected a 0x-prefixed 20-byte hex address")
  .transform((v) => v as `0x${string}`);

export const hash32Schema = z
  .string()
  .regex(/^0x[0-9a-fA-F]{64}$/, "expected a 0x-prefixed 32-byte hex value")
  .transform((v) => v as `0x${string}`);

/** Big integers are stored as base-10 strings (JSON has no bigint). */
export const uintStringSchema = z.string().regex(/^\d+$/, "expected a base-10 integer string");

export const tokenRoleSchema = z.enum(["market", "reward", "wrappedNative"]);

export const deployedTokenSchema = z.object({
  symbol: z.string().min(1),
  name: z.string().min(1),
  address: addressSchema,
  decimals: z.number().int().min(0).max(36),
  role: tokenRoleSchema,
});

export const deployedPairSchema = z.object({
  /** Human label in config order, e.g. "WETH/USDC" (not necessarily token0/token1 order). */
  label: z.string().min(1),
  /** token0 / token1 in the pair's own (sorted) order: seededReserves follow it. */
  token0: addressSchema,
  token1: addressSchema,
  address: addressSchema,
  /** MasterFarm pool id staking this pair's LP. */
  pid: z.number().int().nonnegative(),
  /** [reserve0, reserve1] right after seeding, in raw token units. */
  seededReserves: z.tuple([uintStringSchema, uintStringSchema]),
});

/** One run of scripts/seed-trades.ts. Real swaps at real times; nothing is backdated. */
export const seedTradeRunSchema = z.object({
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
  requested: z.number().int().nonnegative(),
  executed: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  fromBlock: z.number().int().nonnegative(),
  toBlock: z.number().int().nonnegative(),
  perPair: z.record(z.string(), z.number().int().nonnegative()),
});

/** A finished deployment, as the frontend consumes it. */
export const deploymentSchema = z.object({
  status: z.literal("complete"),
  chainId: z.number().int().positive(),
  name: z.string().min(1),
  deployedAt: z.iso.datetime(),
  gitCommit: z.string().min(1),
  deployer: addressSchema,
  /** keccak256 of AetherPair's creation code, as the factory reports it. */
  initCodeHash: hash32Schema,
  /**
   * Block the factory was deployed in: the lower bound for frontend log scans (eth_getLogs).
   * BLOCK SPACE: the RPC's own block numbers, i.e. L2 blocks on Arbitrum/Base/OP. Not comparable
   * with `params.farmStartBlock`, which is in the EVM's block.number space (L1 on Arbitrum).
   */
  logScanFromBlock: z.number().int().nonnegative(),
  contracts: z.object({
    factory: addressSchema,
    router: addressSchema,
    weth: addressSchema,
    farm: addressSchema,
  }),
  params: z.object({
    feeToSetter: addressSchema,
    rewardPerBlock: uintStringSchema,
    /**
     * MasterFarm's constructor startBlock (always "0": rewards start at each pool's add).
     * BLOCK SPACE: the EVM's `block.number` as contracts see it, which is the *L1* block number on
     * Arbitrum. Not comparable with `logScanFromBlock` (RPC/L2 block numbers).
     */
    farmStartBlock: uintStringSchema,
    farmBudget: uintStringSchema,
    /**
     * The block time rewardPerBlock was derived from (config/deploy.ts), in ms. On Arbitrum it's
     * the L1 cadence (block.number there follows L1). The frontend's APR uses it. Optional: files
     * written before phase 8 don't have it.
     */
    rewardBlockTimeMs: z.number().int().positive().optional(),
  }),
  tokens: z.array(deployedTokenSchema).min(1),
  pairs: z.array(deployedPairSchema),
  seedTrades: z.array(seedTradeRunSchema).default([]),
});

export type Deployment = z.output<typeof deploymentSchema>;
export type DeploymentInput = z.input<typeof deploymentSchema>;
export type DeployedToken = z.output<typeof deployedTokenSchema>;
export type DeployedPair = z.output<typeof deployedPairSchema>;
export type SeedTradeRun = z.output<typeof seedTradeRunSchema>;

/**
 * The same file while a deploy is in progress (or after it died). Everything after the identity
 * fields is optional, plus the bookkeeping a resumed run needs:
 *   - `steps`: stepId → tx hash of completed transaction steps
 *   - `pending`: a tx that was broadcast but whose receipt we never saw
 */
export const deploymentStateSchema = z.object({
  status: z.enum(["partial", "complete"]),
  chainId: z.number().int().positive(),
  name: z.string().min(1),
  deployer: addressSchema,
  startedAt: z.iso.datetime(),
  deployedAt: z.iso.datetime().optional(),
  gitCommit: z.string().optional(),
  initCodeHash: hash32Schema.optional(),
  /** See deploymentSchema.logScanFromBlock (RPC/L2 block space). */
  logScanFromBlock: z.number().int().nonnegative().optional(),
  contracts: z
    .object({
      factory: addressSchema.optional(),
      router: addressSchema.optional(),
      weth: addressSchema.optional(),
      farm: addressSchema.optional(),
    })
    .default({}),
  params: deploymentSchema.shape.params.optional(),
  tokens: z.array(deployedTokenSchema).default([]),
  pairs: z
    .array(
      z.object({
        label: z.string().min(1),
        token0: addressSchema.optional(),
        token1: addressSchema.optional(),
        address: addressSchema.optional(),
        pid: z.number().int().nonnegative().optional(),
        seededReserves: z.tuple([uintStringSchema, uintStringSchema]).optional(),
      }),
    )
    .default([]),
  steps: z.record(z.string(), hash32Schema).default({}),
  pending: z.object({ step: z.string(), hash: hash32Schema }).optional(),
  seedTrades: z.array(seedTradeRunSchema).default([]),
});

export type DeploymentState = z.output<typeof deploymentStateSchema>;
