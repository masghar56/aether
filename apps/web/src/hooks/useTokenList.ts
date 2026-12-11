import { useMemo } from "react";
import { getChainMeta } from "@/lib/chainMeta";
import { erc20, nativeToken, type SwapToken } from "@/lib/swap/tokens";
import { useTokenPrefs } from "@/stores/tokenPrefsStore";
import { useChainDeployment } from "./useChainDeployment";

const NO_IMPORTS: never[] = [];

/** Native currency, then every token of the active chain's deployment, then imported ones. */
export function useTokenList(): readonly SwapToken[] {
  const dep = useChainDeployment();
  const imported = useTokenPrefs((s) => s.imported[dep.chainId] ?? NO_IMPORTS);
  return useMemo(() => {
    if (!dep.isSupported) return [];
    const meta = getChainMeta(dep.chainId);
    const list: SwapToken[] = [];
    if (meta) list.push(nativeToken(meta.nativeCurrency));
    for (const t of dep.tokens) list.push(erc20(t.address, t, true));
    for (const t of imported) {
      if (!list.some((x) => x.id === t.address.toLowerCase()))
        list.push(erc20(t.address, t, false));
    }
    return list;
  }, [dep, imported]);
}
