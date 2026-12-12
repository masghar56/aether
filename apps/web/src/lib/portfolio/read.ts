/**
 * Reads one chain's portfolio straight from that chain's public RPC (the wagmi config has a
 * transport for every deployed chain), so nothing depends on which network the wallet is on.
 * Reuses the pools snapshot (reserves, LP supply, farm state) and the farm user reads.
 */
import type { Address } from "viem";
import type { Config } from "wagmi";
import { getBalance, readContracts } from "wagmi/actions";
import type { Deployment } from "@/generated";
import { testTokenAbi } from "@/generated/abis";
import { getChainMeta } from "@/lib/chainMeta";
import { readFarmUser } from "@/lib/farms/actions";
import { fetchPoolsSnapshot } from "@/lib/pools/snapshot";
import { buildPortfolio, derivePrices, type Portfolio } from "./valuation";

export const CHAIN_TIMEOUT_MS = 15_000;

export function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(
      () => reject(new Error(`${what} didn't respond within ${ms / 1000} s`)),
      ms,
    );
    promise.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

export async function readChainPortfolio(
  config: Config,
  p: { chainId: number; deployment: Deployment; account: Address },
): Promise<Portfolio> {
  const d = p.deployment;
  const [snapshot, user, balances, native] = await Promise.all([
    fetchPoolsSnapshot(config, { chainId: p.chainId, deployment: d }),
    readFarmUser(config, { chainId: p.chainId, deployment: d, account: p.account }),
    readContracts(config, {
      allowFailure: false,
      contracts: d.tokens.map((t) => ({
        chainId: p.chainId,
        address: t.address,
        abi: testTokenAbi,
        functionName: "balanceOf" as const,
        args: [p.account] as const,
      })),
    }),
    getBalance(config, { chainId: p.chainId, address: p.account }),
  ]);
  const decimals = new Map(d.tokens.map((t) => [t.address.toLowerCase(), t.decimals]));
  const prices = derivePrices({
    pools: snapshot.rows,
    decimals,
    usdc: d.tokens.find((t) => t.symbol === "USDC")?.address,
  });
  const tok = new Map(d.tokens.map((t) => [t.address.toLowerCase(), t]));
  const meta = getChainMeta(p.chainId);
  return buildPortfolio({
    prices,
    reward: d.tokens.find((t) => t.role === "reward"),
    holdings: [
      {
        symbol: meta?.nativeCurrency.symbol ?? "ETH",
        priceKey: d.contracts.weth,
        decimals: 18,
        balance: native.value,
        isNative: true,
      },
      ...d.tokens.map((t, i) => ({
        symbol: t.symbol,
        priceKey: t.address,
        decimals: t.decimals,
        balance: (balances[i] as bigint | undefined) ?? 0n,
        isNative: false,
      })),
    ],
    positions: snapshot.rows.map((r) => {
      const u = user.find((x) => x.pid === r.pid);
      const t0 = tok.get(r.token0.toLowerCase());
      const t1 = tok.get(r.token1.toLowerCase());
      return {
        label: r.label,
        pair: r.address,
        token0: r.token0,
        token1: r.token1,
        decimals0: t0?.decimals ?? 18,
        decimals1: t1?.decimals ?? 18,
        symbol0: t0?.symbol ?? "?",
        symbol1: t1?.symbol ?? "?",
        reserve0: r.reserve0,
        reserve1: r.reserve1,
        totalSupply: r.totalSupply,
        walletLp: u?.walletLp ?? 0n,
        stakedLp: u?.staked ?? 0n,
        pending: u?.pending ?? 0n,
      };
    }),
  });
}
