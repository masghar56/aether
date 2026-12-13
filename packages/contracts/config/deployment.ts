/**
 * Schema of packages/contracts/deployments/<chainId>.json, the record a deploy leaves behind.
 * The frontend imports `deploymentSchema` / `Deployment` from here (via apps/web/src/generated),
 * so this file must stay free of Node-only imports. It uses `zod/mini` (same validation,
 * tree-shakable): the full `zod` build was 90 kB of the web app's initial chunk.
 */
import * as z from "zod/mini";

export const addressSchema = z.pipe(
  z.string().check(z.regex(/^0x[0-9a-fA-F]{40}$/, "expected a 0x-prefixed 20-byte hex address")),
  z.transform((v: string) => v as `0x${string}`),
);

export const hash32Schema = z.pipe(
  z.string().check(z.regex(/^0x[0-9a-fA-F]{64}$/, "expected a 0x-prefixed 32-byte hex value")),
  z.transform((v: string) => v as `0x${string}`),
);

/** Big integers are stored as base-10 strings (JSON has no bigint). */
export const uintStringSchema = z
  .string()
  .check(z.regex(/^\d+$/, "expected a base-10 integer string"));

export const tokenRoleSchema = z.enum(["market", "reward", "wrappedNative"]);

export const deployedTokenSchema = z.object({
  symbol: z.string().check(z.minLength(1)),
  name: z.string().check(z.minLength(1)),
  address: addressSchema,
  decimals: z.int().check(z.minimum(0), z.maximum(36)),
  role: tokenRoleSchema,
});

export const deployedPairSchema = z.object({
  /** Human label in config order, e.g. "WETH/USDC" (not necessarily token0/token1 order). */
  label: z.string().check(z.minLength(1)),
  /** token0 / token1 in the pair's own (sorted) order: seededReserves follow it. */
  token0: addressSchema,
  token1: addressSchema,
  address: addressSchema,
  /** MasterFarm pool id staking this pair's LP. */
  pid: z.int().check(z.minimum(0)),
  /** [reserve0, reserve1] right after seeding, in raw token units. */
  seededReserves: z.tuple([uintStringSchema, uintStringSchema]),
});

/** One run of scripts/seed-trades.ts. Real swaps at real times; nothing is backdated. */
export const seedTradeRunSchema = z.object({
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
  requested: z.int().check(z.minimum(0)),
  executed: z.int().check(z.minimum(0)),
  skipped: z.int().check(z.minimum(0)),
  fromBlock: z.int().check(z.minimum(0)),
  toBlock: z.int().check(z.minimum(0)),
  perPair: z.record(z.string(), z.int().check(z.minimum(0))),
});

/** A finished deployment, as the frontend consumes it. */
export const deploymentSchema = z.object({
  status: z.literal("complete"),
  chainId: z.int().check(z.positive()),
  name: z.string().check(z.minLength(1)),
  deployedAt: z.iso.datetime(),
  gitCommit: z.string().check(z.minLength(1)),
  deployer: addressSchema,
  /** keccak256 of AetherPair's creation code, as the factory reports it. */
  initCodeHash: hash32Schema,
  /**
   * Block the factory was deployed in: the lower bound for frontend log scans (eth_getLogs).
   * BLOCK SPACE: the RPC's own block numbers, i.e. L2 blocks on Arbitrum/Base/OP. Not comparable
   * with `params.farmStartBlock`, which is in the EVM's block.number space (L1 on Arbitrum).
   */
  logScanFromBlock: z.int().check(z.minimum(0)),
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
    rewardBlockTimeMs: z.optional(z.int().check(z.positive())),
  }),
  tokens: z.array(deployedTokenSchema).check(z.minLength(1)),
  pairs: z.array(deployedPairSchema),
  seedTrades: z._default(z.array(seedTradeRunSchema), []),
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
 *   - `pending`: a tx being sent whose receipt we never saw. `nonce` is saved BEFORE the
 *     broadcast, `hash` right after it (hardhat's signer can't sign without sending), so a crash in
 *     between leaves the nonce: a resume re-uses it or sees it used, and never sends a second copy.
 */
export const deploymentStateSchema = z.object({
  status: z.enum(["partial", "complete"]),
  chainId: z.int().check(z.positive()),
  name: z.string().check(z.minLength(1)),
  deployer: addressSchema,
  startedAt: z.iso.datetime(),
  deployedAt: z.optional(z.iso.datetime()),
  gitCommit: z.optional(z.string()),
  initCodeHash: z.optional(hash32Schema),
  /** See deploymentSchema.logScanFromBlock (RPC/L2 block space). */
  logScanFromBlock: z.optional(z.int().check(z.minimum(0))),
  contracts: z._default(
    z.object({
      factory: z.optional(addressSchema),
      router: z.optional(addressSchema),
      weth: z.optional(addressSchema),
      farm: z.optional(addressSchema),
    }),
    {},
  ),
  params: z.optional(deploymentSchema.shape.params),
  tokens: z._default(z.array(deployedTokenSchema), []),
  pairs: z._default(
    z.array(
      z.object({
        label: z.string().check(z.minLength(1)),
        token0: z.optional(addressSchema),
        token1: z.optional(addressSchema),
        address: z.optional(addressSchema),
        pid: z.optional(z.int().check(z.minimum(0))),
        seededReserves: z.optional(z.tuple([uintStringSchema, uintStringSchema])),
      }),
    ),
    [],
  ),
  steps: z._default(z.record(z.string(), hash32Schema), {}),
  pending: z.optional(
    z.object({
      step: z.string(),
      nonce: z.optional(z.int().check(z.minimum(0))),
      hash: z.optional(hash32Schema),
    }),
  ),
  seedTrades: z._default(z.array(seedTradeRunSchema), []),
});

export type DeploymentState = z.output<typeof deploymentStateSchema>;
