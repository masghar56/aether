import type { Address } from "viem";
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

/**
 * Quotes every candidate path in one batched read (Multicall3 where the chain has it), picks
 * the best, then reads the winning route's reserves for price impact. Between the round trips
 * it checks `signal`, so a superseded quote stops early (an in-flight HTTP request itself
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

  const results = await readContracts(config, {
    allowFailure: true,
    contracts: paths.map((path) => ({
      chainId: req.chainId,
      address: req.router,
      abi: aetherRouterAbi,
      functionName: fn,
      args: [req.amount, path],
    })),
  });
  check(signal);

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

  // Reserves of each pool on the winning path (for price impact).
  const pairs = await readContracts(config, {
    allowFailure: false,
    contracts: best.path.slice(0, -1).map((a, i) => ({
      chainId: req.chainId,
      address: req.factory,
      abi: aetherFactoryAbi,
      functionName: "getPair" as const,
      args: [a, best.path[i + 1] ?? a] as const,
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

  const hops: HopInfo[] = pairs.map((pair, i) => {
    const reserves = pairReads[i * 2] as readonly [bigint, bigint, number];
    const token0 = pairReads[i * 2 + 1] as Address;
    const tokenIn = best.path[i] as Address;
    const tokenOut = best.path[i + 1] as Address;
    const inIs0 = sameAddress(tokenIn, token0);
    return {
      pair,
      tokenIn,
      tokenOut,
      reserveIn: inIs0 ? reserves[0] : reserves[1],
      reserveOut: inIs0 ? reserves[1] : reserves[0],
    };
  });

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
