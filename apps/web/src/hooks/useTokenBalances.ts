import { useMemo } from "react";
import type { Address } from "viem";
import { useBalance, useReadContracts } from "wagmi";
import { testTokenAbi } from "@/generated/abis";
import type { SwapToken } from "@/lib/swap/tokens";

/** Balances by token id for `account` (empty map while disconnected or loading). */
export function useTokenBalances(
  tokens: readonly SwapToken[],
  account: Address | undefined,
  chainId: number,
): { balances: ReadonlyMap<string, bigint>; isLoading: boolean } {
  const erc20s = useMemo(
    () => tokens.filter((t): t is Extract<SwapToken, { kind: "erc20" }> => t.kind === "erc20"),
    [tokens],
  );
  const native = useBalance({ address: account, chainId, query: { enabled: Boolean(account) } });
  const reads = useReadContracts({
    allowFailure: true,
    contracts: erc20s.map((t) => ({
      chainId,
      address: t.address,
      abi: testTokenAbi,
      functionName: "balanceOf" as const,
      args: [account ?? "0x0000000000000000000000000000000000000000"] as const,
    })),
    query: { enabled: Boolean(account) && erc20s.length > 0 },
  });
  const balances = useMemo(() => {
    const m = new Map<string, bigint>();
    if (native.data) m.set("native", native.data.value);
    reads.data?.forEach((r, i) => {
      const t = erc20s[i];
      if (t && r.status === "success" && typeof r.result === "bigint") m.set(t.id, r.result);
    });
    return m;
  }, [native.data, reads.data, erc20s]);
  return { balances, isLoading: native.isLoading || reads.isLoading };
}
