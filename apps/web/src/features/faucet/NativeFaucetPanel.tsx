import { Icon } from "@/components/ui/Icon";
import { Panel } from "@/components/ui/Panel";
import { ALL_CHAIN_META, getChainMeta } from "@/lib/chainMeta";

/**
 * Native gas can't come from Aether: it's the chain's own currency. Links to the official faucet
 * of the connected chain (URLs from config/chains.ts via chainMeta, never hard-coded here), or
 * to all of them when the chain isn't one of ours.
 */
export function NativeFaucetPanel({ chainId }: { chainId: number | undefined }) {
  const meta = chainId !== undefined ? getChainMeta(chainId) : undefined;
  const list = meta && !meta.isLocal ? [meta] : ALL_CHAIN_META.filter((m) => !m.isLocal);
  return (
    <Panel aria-label="Native gas faucets" className="flex flex-col gap-3 text-sm">
      <h2 className="font-display text-lg font-semibold tracking-wide">
        Native gas{meta ? ` (${meta.nativeCurrency.symbol})` : ""}
      </h2>
      <p className="text-ink-muted">
        Every transaction needs the chain's native currency for gas, and{" "}
        <strong className="text-ink">Aether can't mint it</strong>. Get it from the chain's own
        faucet; the claims above only cover Aether's test tokens.
      </p>
      {meta?.isLocal ? (
        <p className="rounded-xl border border-line bg-panel px-3 py-2">
          On the local Hardhat node, the dev accounts start with 10,000 ETH each. Import one into
          your wallet (see the README); there's no faucet to visit.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <span
                  aria-hidden
                  className="size-2.5 rounded-full"
                  style={{ backgroundColor: m.accent }}
                />
                {m.name} <span className="text-ink-subtle">({m.nativeCurrency.symbol})</span>
              </span>
              <span className="flex flex-wrap gap-3">
                {m.faucets.map((url) => (
                  <a
                    key={url}
                    href={url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 text-primary hover:underline"
                  >
                    {new URL(url).hostname}
                    <Icon name="external" size={14} />
                  </a>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
