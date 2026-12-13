/**
 * Reads market prices for a deployment (phase 13). CHAIN: one batched read of every configured
 * Chainlink feed (decimals + latestRoundData) plus the latest block, then the shared
 * checkFeedRound (staleness by the chain's clock). Pegs and AETH's synthetic price come from
 * config. A feed that fails, is stale or isn't configured leaves its tokens out of the map.
 */
import { parseAbi, type Address } from "viem";
import type { Config } from "wagmi";
import { getBlock, readContracts } from "wagmi/actions";
import { getChainById } from "@aether/contracts/config/chains";
import { checkFeedRound, MARKET, marketSourceFor } from "@aether/contracts/config/market";
import type { Deployment } from "@/generated";
import type { UsdPrice } from "./market";

const aggregatorAbi = parseAbi([
  "function decimals() view returns (uint8)",
  "function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)",
]);

export async function fetchMarketPrices(
  config: Config,
  args: { chainId: number; deployment: Deployment; nativeSymbol: string },
): Promise<Map<string, UsdPrice>> {
  const feeds = getChainById(args.chainId)?.priceFeeds ?? {};
  const out = new Map<string, UsdPrice>();
  const wanted = new Map<Address, string[]>(); // feed → token addresses
  for (const t of args.deployment.tokens) {
    const src = marketSourceFor(t, args.nativeSymbol);
    if (!src) continue;
    if (src.kind !== "chainlink") {
      out.set(t.address.toLowerCase(), { usd: Number(src.usd), source: src.kind });
      continue;
    }
    const feed = feeds[src.asset];
    if (!feed) continue;
    wanted.set(feed, [...(wanted.get(feed) ?? []), t.address.toLowerCase()]);
  }
  if (wanted.size === 0) return out;

  const list = [...wanted.keys()];
  const [block, reads] = await Promise.all([
    getBlock(config, { chainId: args.chainId }),
    readContracts(config, {
      allowFailure: true,
      contracts: list.flatMap((address) => [
        { chainId: args.chainId, address, abi: aggregatorAbi, functionName: "decimals" as const },
        {
          chainId: args.chainId,
          address,
          abi: aggregatorAbi,
          functionName: "latestRoundData" as const,
        },
      ]),
    }),
  ]);
  list.forEach((feed, i) => {
    const dec = reads[i * 2];
    const round = reads[i * 2 + 1];
    if (dec?.status !== "success" || round?.status !== "success") return;
    const r = round.result as readonly [bigint, bigint, bigint, bigint, bigint];
    const check = checkFeedRound(
      { answer: r[1], updatedAt: r[3], decimals: Number(dec.result) },
      Number(block.timestamp),
      MARKET.stalenessSec,
    );
    if (!check.ok) return; // stale or bad: no number rather than a wrong one
    const usd = Number(check.usd18) / 1e18;
    for (const token of wanted.get(feed) ?? []) out.set(token, { usd, source: "chainlink" });
  });
  return out;
}
