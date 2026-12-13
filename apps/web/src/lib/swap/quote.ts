import { encodePacked, getCreate2Address, keccak256, type Address, type Hex } from "viem";
import type { Config } from "wagmi";
import { readContracts } from "wagmi/actions";
import { aetherFactoryAbi, aetherPairAbi, aetherRouterAbi } from "@/generated/abis";
import { classifyQuoteFailures, type QuoteFailure } from "./errors";
import { priceImpactPct, type HopReserves } from "./math";
import { candidatePaths, pickBestQuote, type PathQuote, type TradeMode } from "./routing";
import { sameAddress } from "./tokens";

export interface QuoteRequest {
  readonly chainId: number;
  readonly router: Address;
  readonly factory: Address;
  /** Path addresses (native already mapped to the wrapped native). */
  readonly tokenIn: Address;
  readonly tokenOut: Address;
  readonly mode: TradeMode;
  /** Exact input (exactIn) or exact output (exactOut), raw units. */
  readonly amount: bigint;
  /** Hop candidates, e.g. [WETH, USDC, AETH]. */
  readonly intermediates: readonly Address[];
  /**
   * The factory's INIT_CODE_PAIR_HASH, from the deployment file (the deploy reads it from the
   * factory and its invariants re-check it; it is never a constant in code). With it, every
   * candidate pool's reserves are read in the same multicall as the quotes: one round trip.
   * Without it, or if a computed pair doesn't check out, the winner's pools are looked up
   * through the factory (two more round trips).
   */
  readonly initCodeHash?: Hex;
}

export interface HopInfo extends HopReserves {
  readonly pair: Address;
  readonly tokenIn: Address;
  readonly tokenOut: Address;
}

export type SwapQuote =
  | {
      readonly status: "ok";
      readonly mode: TradeMode;
      readonly path: readonly Address[];
      readonly amountIn: bigint;
      readonly amountOut: bigint;
      readonly hops: readonly HopInfo[];
      readonly priceImpactPct: number;
      /** How many candidate paths were quoted, and how many succeeded. */
      readonly candidates: number;
      readonly viable: number;
    }
  | { readonly status: QuoteFailure };

function isBigintArray(x: unknown): x is readonly bigint[] {
  return Array.isArray(x) && x.every((v) => typeof v === "bigint");
}

function check(signal: AbortSignal | undefined) {
  signal?.throwIfAborted();
}

const sortTokens = (a: Address, b: Address): [Address, Address] =>
  BigInt(a) < BigInt(b) ? [a, b] : [b, a];

/** The pair (a, b)'s CREATE2 address, derived exactly as AetherFactory.createPair does. */
export function pairAddressFor(factory: Address, a: Address, b: Address, initCodeHash: Hex) {
  const [token0, token1] = sortTokens(a, b);
  return {
    token0,
    pair: getCreate2Address({
      from: factory,
      salt: keccak256(encodePacked(["address", "address"], [token0, token1])),
      bytecodeHash: initCodeHash,
    }),
  };
}

const poolKey = (a: Address, b: Address) => sortTokens(a, b).join(":").toLowerCase();

function toHop(
  pair: Address,
  tokenIn: Address,
  tokenOut: Address,
  reserves: readonly [bigint, bigint, number],
  token0: Address,
): HopInfo {
  const inIs0 = sameAddress(tokenIn, token0);
  return {
    pair,
    tokenIn,
    tokenOut,
    reserveIn: inIs0 ? reserves[0] : reserves[1],
    reserveOut: inIs0 ? reserves[1] : reserves[0],
  };
}

function isReserves(x: unknown): x is readonly [bigint, bigint, number] {
  return Array.isArray(x) && typeof x[0] === "bigint" && typeof x[1] === "bigint";
}

/** The fallback: the winning path's pools through factory.getPair, then their reserves. */
async function readHopsViaFactory(
  config: Config,
  req: QuoteRequest,
  path: readonly Address[],
  signal: AbortSignal | undefined,
): Promise<HopInfo[]> {
  const pairs = await readContracts(config, {
    allowFailure: false,
    contracts: path.slice(0, -1).map((a, i) => ({
      chainId: req.chainId,
      address: req.factory,
      abi: aetherFactoryAbi,
      functionName: "getPair" as const,
      args: [a, path[i + 1] ?? a] as const,
    })),
  });
  check(signal);
  const pairReads = await readContracts(config, {
    allowFailure: false,
    contracts: pairs.flatMap((pair) => [
      {
        chainId: req.chainId,
        address: pair,
        abi: aetherPairAbi,
        functionName: "getReserves" as const,
      },
      { chainId: req.chainId, address: pair, abi: aetherPairAbi, functionName: "token0" as const },
    ]),
  });
  check(signal);
  return pairs.map((pair, i) =>
    toHop(
      pair,
      path[i] as Address,
      path[i + 1] as Address,
      pairReads[i * 2] as readonly [bigint, bigint, number],
      pairReads[i * 2 + 1] as Address,
    ),
  );
}

/**
 * Quotes every candidate path and reads every candidate pool's reserves (for price impact) in
 * one batched read: a single Multicall3 `eth_call` where the chain has it. Pool addresses are
 * computed with CREATE2 from `initCodeHash`; each is checked by its token0, and if the winning
 * route's pools don't all check out, they are read through the factory instead. Between round
 * trips it checks `signal`, so a superseded quote stops early (an in-flight HTTP request itself
 * can't be cancelled through viem's actions).
 */
export async function fetchSwapQuote(
  config: Config,
  req: QuoteRequest,
  signal?: AbortSignal,
): Promise<SwapQuote> {
  const paths = candidatePaths(req.tokenIn, req.tokenOut, req.intermediates);
  if (paths.length === 0) return { status: "noRoute" };
  const fn = req.mode === "exactIn" ? "getAmountsOut" : "getAmountsIn";

  // Every distinct pool on any candidate path (at most 7 for 3 intermediates).
  const pools = new Map<string, { pair: Address; token0: Address }>();
  if (req.initCodeHash) {
    for (const path of paths) {
      for (let i = 0; i + 1 < path.length; i++) {
        const a = path[i] as Address;
        const b = path[i + 1] as Address;
        const key = poolKey(a, b);
        if (!pools.has(key)) pools.set(key, pairAddressFor(req.factory, a, b, req.initCodeHash));
      }
    }
  }
  const poolList = [...pools.values()];

  const all = await readContracts(config, {
    allowFailure: true,
    contracts: [
      ...paths.map((path) => ({
        chainId: req.chainId,
        address: req.router,
        abi: aetherRouterAbi,
        functionName: fn,
        args: [req.amount, path] as const,
      })),
      ...poolList.flatMap(({ pair }) => [
        {
          chainId: req.chainId,
          address: pair,
          abi: aetherPairAbi,
          functionName: "getReserves" as const,
        },
        {
          chainId: req.chainId,
          address: pair,
          abi: aetherPairAbi,
          functionName: "token0" as const,
        },
      ]),
    ],
  });
  check(signal);
  const results = all.slice(0, paths.length);
  const poolReads = new Map<
    string,
    { reserves: readonly [bigint, bigint, number]; token0: Address }
  >();
  [...pools.keys()].forEach((key, j) => {
    const r = all[paths.length + j * 2];
    const t = all[paths.length + j * 2 + 1];
    const expected = poolList[j];
    // A pool counts only if it answered and its token0 is the one CREATE2 was computed from;
    // a missing pair (no code) fails, and a wrong hash would give a wrong token0 or no code.
    if (
      expected &&
      r?.status === "success" &&
      t?.status === "success" &&
      isReserves(r.result) &&
      typeof t.result === "string" &&
      sameAddress(t.result as Address, expected.token0)
    ) {
      poolReads.set(key, { reserves: r.result, token0: expected.token0 });
    }
  });

  const quotes: (PathQuote | undefined)[] = results.map((r, i) =>
    // getAmountsOut/getAmountsIn both return uint256[], but with functionName as a union TS
    // infers the wrong result type; check the shape at runtime instead of trusting a cast.
    r.status === "success" && isBigintArray(r.result)
      ? { path: paths[i] ?? [], amounts: r.result }
      : undefined,
  );
  const best = pickBestQuote(quotes, req.mode);
  if (!best) {
    const anyZero = quotes.some(
      (q) => q && (q.amounts[q.amounts.length - 1] === 0n || q.amounts[0] === 0n),
    );
    if (anyZero) return { status: "tooSmall" };
    return {
      status: classifyQuoteFailures(
        results.map((r) => (r.status === "failure" ? r.error : undefined)).filter(Boolean),
      ),
    };
  }

  // Reserves of each pool on the winning path (for price impact): from the same multicall when
  // every one of them checked out, otherwise through the factory.
  const fromBatch: HopInfo[] = [];
  for (let i = 0; i + 1 < best.path.length; i++) {
    const tokenIn = best.path[i] as Address;
    const tokenOut = best.path[i + 1] as Address;
    const key = poolKey(tokenIn, tokenOut);
    const read = poolReads.get(key);
    const pool = pools.get(key);
    if (!read || !pool) break;
    fromBatch.push(toHop(pool.pair, tokenIn, tokenOut, read.reserves, read.token0));
  }
  const hops =
    fromBatch.length === best.path.length - 1
      ? fromBatch
      : await readHopsViaFactory(config, req, best.path, signal);

  const amountIn = best.amounts[0] ?? 0n;
  const amountOut = best.amounts[best.amounts.length - 1] ?? 0n;
  return {
    status: "ok",
    mode: req.mode,
    path: best.path,
    amountIn,
    amountOut,
    hops,
    priceImpactPct: priceImpactPct(amountIn, amountOut, hops),
    candidates: paths.length,
    viable: quotes.filter(Boolean).length,
  };
}
