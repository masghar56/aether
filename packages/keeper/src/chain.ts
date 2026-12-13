/**
 * Everything that touches a chain: network + key resolution, reads (feeds, reserves, balances,
 * gas) and simulate-then-send swaps. Plain viem, no Hardhat: the keeper runs anywhere with an RPC
 * URL and a key (GitHub Actions included).
 */
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  parseAbi,
  parseUnits,
  type Account,
  type Address,
  type Chain,
  type PublicClient,
  type WalletClient,
} from "viem";
import { mnemonicToAccount, privateKeyToAccount } from "viem/accounts";
import {
  CHAINS,
  LOCAL_CHAIN,
  MULTICALL3_ADDRESS,
  resolveRpcUrl,
  type AetherChain,
  type ChainKey,
  type FeedAsset,
} from "@aether/contracts/config/chains";
import type { Deployment } from "@aether/contracts/config/deployment";
import { checkFeedRound, KEEPER_ADDRESSES, marketSourceFor } from "@aether/contracts/config/market";
import type { MarketPrice, PlannedTrade, PoolState, TokenInfo } from "./plan";

export const aggregatorAbi = parseAbi([
  "function decimals() view returns (uint8)",
  "function description() view returns (string)",
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
]);
export const pairAbi = parseAbi([
  "function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
]);
export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function mint(address to, uint256 amount)",
]);
export const routerAbi = parseAbi([
  "function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)",
  "function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)",
  "function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)",
]);

/** The Hardhat test mnemonic: the local node's dev accounts (public, testnet only). */
export const HARDHAT_MNEMONIC = "test test test test test test test test test test test junk";
export const LOCAL_KEEPER_INDEX = 19;

export type NetworkKey = "local" | ChainKey;

export interface KeeperNetwork {
  readonly key: NetworkKey;
  readonly chainId: number;
  readonly name: string;
  readonly rpcUrl: string;
  readonly nativeSymbol: string;
  readonly feeds: Partial<Record<FeedAsset, Address>>;
  readonly chain: Chain;
}

export function resolveNetwork(
  key: NetworkKey,
  env: Record<string, string | undefined>,
  feedOverrides: Partial<Record<FeedAsset, Address>> = {},
): KeeperNetwork {
  if (key === "local") {
    const rpcUrl = env.LOCALHOST_RPC_URL || LOCAL_CHAIN.rpcUrl;
    return {
      key,
      chainId: LOCAL_CHAIN.id,
      name: LOCAL_CHAIN.name,
      rpcUrl,
      nativeSymbol: LOCAL_CHAIN.nativeCurrency.symbol,
      feeds: { ...feedOverrides },
      chain: defineChain({
        id: LOCAL_CHAIN.id,
        name: LOCAL_CHAIN.name,
        nativeCurrency: LOCAL_CHAIN.nativeCurrency,
        rpcUrls: { default: { http: [rpcUrl] } },
        contracts: { multicall3: { address: MULTICALL3_ADDRESS } },
      }),
    };
  }
  const c: AetherChain = CHAINS[key];
  const rpcUrl = resolveRpcUrl(c, env);
  return {
    key,
    chainId: c.id,
    name: c.name,
    rpcUrl,
    nativeSymbol: c.nativeCurrency.symbol,
    feeds: { ...(c.priceFeeds ?? {}), ...feedOverrides },
    chain: defineChain({
      id: c.id,
      name: c.name,
      nativeCurrency: c.nativeCurrency,
      rpcUrls: { default: { http: [rpcUrl] } },
      contracts: { multicall3: { address: MULTICALL3_ADDRESS } },
    }),
  };
}

/**
 * The keeper's account: Hardhat dev #19 locally, KEEPER_PRIVATE_KEY elsewhere. It must match
 * KEEPER_ADDRESSES (config/market.ts), so a wrong key (e.g. the deployer's) is refused.
 */
export function keeperAccount(net: KeeperNetwork, env: Record<string, string | undefined>) {
  const account: Account =
    net.key === "local"
      ? mnemonicToAccount(HARDHAT_MNEMONIC, { addressIndex: LOCAL_KEEPER_INDEX })
      : privateKeyToAccount(requireKey(env.KEEPER_PRIVATE_KEY, "KEEPER_PRIVATE_KEY"));
  const expected = KEEPER_ADDRESSES[net.chainId];
  if (!expected) throw new Error(`No keeper address configured for chain ${net.chainId}`);
  if (account.address.toLowerCase() !== expected.toLowerCase()) {
    throw new Error(
      `KEEPER_PRIVATE_KEY is for ${account.address}, but chain ${net.chainId}'s keeper is ` +
        `${expected} (config/market.ts). Refusing to run with another account.`,
    );
  }
  return account;
}

export function requireKey(v: string | undefined, name: string): `0x${string}` {
  const k = v?.trim();
  if (!k) throw new Error(`${name} is not set (see .env.example)`);
  return (k.startsWith("0x") ? k : `0x${k}`) as `0x${string}`;
}

export function clients(net: KeeperNetwork, account?: Account) {
  const transport = http(net.rpcUrl, { batch: true, retryCount: net.key === "local" ? 0 : 3 });
  // A local node mines instantly: poll receipts fast. Public chains keep viem's 4 s default.
  const pollingInterval = net.key === "local" ? 200 : 4_000;
  const publicClient = createPublicClient({
    chain: net.chain,
    transport,
    pollingInterval,
  }) as PublicClient;
  const walletClient = account
    ? (createWalletClient({
        account,
        chain: net.chain,
        transport,
        pollingInterval,
      }) as WalletClient)
    : undefined;
  return { publicClient, walletClient };
}

export function tokenInfos(d: Deployment): Map<string, TokenInfo> {
  return new Map(
    d.tokens.map((t) => [
      t.address.toLowerCase(),
      {
        symbol: t.symbol,
        address: t.address,
        decimals: t.decimals,
        isWrappedNative: t.role === "wrappedNative",
      },
    ]),
  );
}

/** Market price per token symbol: feeds read and checked, pegs and synthetic prices from config. */
export async function readMarketPrices(
  client: PublicClient,
  d: Deployment,
  net: KeeperNetwork,
  nowSec: number,
  stalenessSec: number,
): Promise<Map<string, MarketPrice>> {
  const out = new Map<string, MarketPrice>();
  const feedCache = new Map<string, Promise<MarketPrice>>();
  for (const t of d.tokens) {
    const src = marketSourceFor(t, net.nativeSymbol);
    if (!src) {
      out.set(t.symbol, { ok: false, reason: "no market source configured" });
    } else if (src.kind !== "chainlink") {
      out.set(t.symbol, { ok: true, usd18: parseUnits(src.usd, 18), source: src.kind });
    } else {
      const feed = net.feeds[src.asset];
      if (!feed) {
        out.set(t.symbol, {
          ok: false,
          reason: `no ${src.asset}/USD feed configured on ${net.name}`,
        });
        continue;
      }
      let p = feedCache.get(feed);
      if (!p) {
        p = readFeed(client, feed, nowSec, stalenessSec, src.asset);
        feedCache.set(feed, p);
      }
      out.set(t.symbol, await p);
    }
  }
  return out;
}

async function readFeed(
  client: PublicClient,
  feed: Address,
  nowSec: number,
  stalenessSec: number,
  asset: string,
): Promise<MarketPrice> {
  try {
    const [decimals, round] = await Promise.all([
      client.readContract({ address: feed, abi: aggregatorAbi, functionName: "decimals" }),
      client.readContract({ address: feed, abi: aggregatorAbi, functionName: "latestRoundData" }),
    ]);
    const check = checkFeedRound(
      { answer: round[1], updatedAt: round[3], decimals },
      nowSec,
      stalenessSec,
    );
    return check.ok
      ? { ok: true, usd18: check.usd18, source: "chainlink" }
      : { ok: false, reason: `${asset}/USD feed ${check.reason}` };
  } catch (e) {
    return { ok: false, reason: `${asset}/USD feed read failed: ${shortError(e)}` };
  }
}

export async function readPools(client: PublicClient, d: Deployment): Promise<PoolState[]> {
  const infos = tokenInfos(d);
  const reserves = await Promise.all(
    d.pairs.map((p) =>
      client.readContract({ address: p.address, abi: pairAbi, functionName: "getReserves" }),
    ),
  );
  return d.pairs.map((p, i) => {
    const t0 = infos.get(p.token0.toLowerCase());
    const t1 = infos.get(p.token1.toLowerCase());
    if (!t0 || !t1) throw new Error(`pair ${p.label}: token not in the deployment`);
    const r = reserves[i];
    return {
      label: p.label,
      address: p.address,
      token0: t0,
      token1: t1,
      reserve0: r?.[0] ?? 0n,
      reserve1: r?.[1] ?? 0n,
    };
  });
}

/** Keeper balances by symbol; the wrapped native's entry is the native balance it spends. */
export async function readBalances(
  client: PublicClient,
  d: Deployment,
  who: Address,
): Promise<Map<string, bigint>> {
  const entries = await Promise.all(
    d.tokens.map(async (t) => {
      const bal =
        t.role === "wrappedNative"
          ? await client.getBalance({ address: who })
          : await client.readContract({
              address: t.address,
              abi: erc20Abi,
              functionName: "balanceOf",
              args: [who],
            });
      return [t.symbol, bal] as const;
    }),
  );
  return new Map(entries);
}

export interface SentTrade {
  readonly approveHash?: `0x${string}`;
  /** Gas of the approval, when one was needed (0 otherwise). */
  readonly approveGasUsed: bigint;
  readonly hash: `0x${string}`;
  readonly status: "success" | "reverted";
  readonly gasUsed: bigint;
}

/**
 * Sends one planned trade: exact approval if needed, then the swap, each simulated first. The
 * swap carries a slippage guard (amountOutMin = expected × (1 − slippage)) and a deadline
 * (latest block time + deadlineSec). Native in/out uses the router's ETH variants, so the keeper
 * never needs wrapped-native inventory.
 */
export async function sendTrade(
  publicClient: PublicClient,
  walletClient: WalletClient,
  account: Account,
  d: Deployment,
  trade: PlannedTrade,
  opts: { slippageBps: bigint; deadlineSec: number },
): Promise<SentTrade> {
  const router = d.contracts.router;
  const block = await publicClient.getBlock();
  const deadline = block.timestamp + BigInt(opts.deadlineSec);
  const minOut = (trade.expectedOut * (10_000n - opts.slippageBps)) / 10_000n;
  const path = [trade.sell.address, trade.buy.address] as const;
  const to = account.address;
  const chain = walletClient.chain;

  let approveHash: `0x${string}` | undefined;
  let approveGasUsed = 0n;
  if (!trade.sell.isWrappedNative) {
    const allowance = await publicClient.readContract({
      address: trade.sell.address,
      abi: erc20Abi,
      functionName: "allowance",
      args: [to, router],
    });
    if (allowance < trade.amountIn) {
      const { request } = await publicClient.simulateContract({
        account,
        address: trade.sell.address,
        abi: erc20Abi,
        functionName: "approve",
        args: [router, trade.amountIn],
      });
      approveHash = await walletClient.writeContract({ ...request, chain });
      const r = await publicClient.waitForTransactionReceipt({ hash: approveHash });
      if (r.status !== "success") throw new Error(`approve ${trade.sell.symbol} reverted`);
      approveGasUsed = r.gasUsed;
    }
  }

  let hash: `0x${string}`;
  if (trade.sell.isWrappedNative) {
    const { request } = await publicClient.simulateContract({
      account,
      address: router,
      abi: routerAbi,
      functionName: "swapExactETHForTokens",
      args: [minOut, [...path], to, deadline],
      value: trade.amountIn,
    });
    hash = await walletClient.writeContract({ ...request, chain });
  } else if (trade.buy.isWrappedNative) {
    const { request } = await publicClient.simulateContract({
      account,
      address: router,
      abi: routerAbi,
      functionName: "swapExactTokensForETH",
      args: [trade.amountIn, minOut, [...path], to, deadline],
    });
    hash = await walletClient.writeContract({ ...request, chain });
  } else {
    const { request } = await publicClient.simulateContract({
      account,
      address: router,
      abi: routerAbi,
      functionName: "swapExactTokensForTokens",
      args: [trade.amountIn, minOut, [...path], to, deadline],
    });
    hash = await walletClient.writeContract({ ...request, chain });
  }
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  return {
    ...(approveHash ? { approveHash } : {}),
    approveGasUsed,
    hash,
    status: receipt.status,
    gasUsed: receipt.gasUsed,
  };
}

/** First line of an error, with any URL (which may carry an RPC API key) removed. */
export function shortError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  return (msg.split("\n")[0] ?? msg).replace(/https?:\/\/\S+/g, "<rpc>");
}
