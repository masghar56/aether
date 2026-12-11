import { useId, useMemo, useState } from "react";
import { isAddress, type Address } from "viem";
import { useReadContracts } from "wagmi";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { Spinner } from "@/components/ui/Spinner";
import { TokenIcon } from "@/components/ui/TokenIcon";
import { testTokenAbi } from "@/generated/abis";
import { chainLabel } from "@/lib/chainMeta";
import { cn } from "@/lib/cn";
import { formatTokenAmount } from "@/lib/format";
import { matchesQuery, sortTokens } from "@/lib/swap/tokenSearch";
import { erc20, type SwapToken } from "@/lib/swap/tokens";
import { useTokenPrefs } from "@/stores/tokenPrefsStore";

export interface TokenSelectModalProps {
  open: boolean;
  onClose: () => void;
  onSelect: (token: SwapToken) => void;
  chainId: number;
  tokens: readonly SwapToken[];
  balances: ReadonlyMap<string, bigint>;
  prices: ReadonlyMap<string, number>;
  selectedId: string | undefined;
}

function UnverifiedBadge() {
  return (
    <span className="rounded-md border border-warning/40 bg-warning-soft px-1.5 py-0.5 text-[0.65rem] font-medium tracking-wide text-warning uppercase">
      Unverified
    </span>
  );
}

export function TokenSelectModal(props: TokenSelectModalProps) {
  const { open, onClose, onSelect, chainId, tokens, balances, prices, selectedId } = props;
  const [query, setQuery] = useState("");
  const [pendingImport, setPendingImport] = useState<SwapToken | undefined>();
  const [acknowledged, setAcknowledged] = useState(false);
  const ackId = useId();
  const recentIds = useTokenPrefs((s) => s.recent[chainId]);
  const pushRecent = useTokenPrefs((s) => s.pushRecent);
  const importToken = useTokenPrefs((s) => s.importToken);

  const trimmed = query.trim();
  const pastedAddress = isAddress(trimmed, { strict: false }) ? (trimmed as Address) : undefined;
  const known = pastedAddress
    ? tokens.find(
        (t) => t.kind === "erc20" && t.address.toLowerCase() === pastedAddress.toLowerCase(),
      )
    : undefined;

  const lookup = useReadContracts({
    allowFailure: false,
    contracts: pastedAddress
      ? (["symbol", "name", "decimals"] as const).map((functionName) => ({
          chainId,
          address: pastedAddress,
          abi: testTokenAbi,
          functionName,
        }))
      : [],
    query: { enabled: Boolean(pastedAddress) && !known, retry: false },
  });
  const pasted = useMemo(() => {
    if (!pastedAddress || !lookup.data) return undefined;
    const [symbol, name, decimals] = lookup.data as unknown as [string, string, number];
    if (typeof symbol !== "string" || typeof decimals !== "number") return undefined;
    return erc20(pastedAddress, { symbol, name: String(name), decimals }, false);
  }, [pastedAddress, lookup.data]);

  const list = useMemo(
    () =>
      sortTokens(
        tokens.filter((t) => matchesQuery(t, query)),
        balances,
        prices,
      ),
    [tokens, query, balances, prices],
  );
  const recent = (recentIds ?? [])
    .map((id) => tokens.find((t) => t.id === id))
    .filter((t): t is SwapToken => t !== undefined);

  function close() {
    setQuery("");
    setPendingImport(undefined);
    setAcknowledged(false);
    onClose();
  }

  function choose(t: SwapToken) {
    if (t.kind === "erc20" && !t.verified && !tokens.some((x) => x.id === t.id)) {
      setPendingImport(t);
      return;
    }
    pushRecent(chainId, t.id);
    onSelect(t);
    close();
  }

  if (pendingImport && pendingImport.kind === "erc20") {
    return (
      <Modal open={open} onClose={close} title="Import an unverified token">
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3 rounded-xl border border-line bg-panel p-3">
            <TokenIcon symbol={pendingImport.symbol} size={36} />
            <div className="min-w-0">
              <p className="font-medium">
                {pendingImport.symbol}{" "}
                <span className="text-ink-muted">· {pendingImport.name}</span>
              </p>
              <p className="num truncate text-xs text-ink-subtle">{pendingImport.address}</p>
            </div>
          </div>
          <p className="rounded-xl border border-warning/30 bg-warning-soft p-3 text-sm text-warning">
            This token isn't part of Aether's deployment on {chainLabel(chainId)}. Anyone can create
            a token with any name and symbol, including copies of real ones. Make sure this is the
            address you meant, and that a pool for it actually exists.
          </p>
          <label htmlFor={ackId} className="flex items-start gap-2.5 text-sm">
            <input
              id={ackId}
              type="checkbox"
              checked={acknowledged}
              onChange={(e) => setAcknowledged(e.target.checked)}
              className="mt-0.5 size-4 accent-[var(--color-warning)]"
            />
            I understand this token is unverified.
          </label>
          <div className="flex gap-2">
            <Button variant="ghost" className="flex-1" onClick={() => setPendingImport(undefined)}>
              Back
            </Button>
            <Button
              className="flex-1"
              disabled={!acknowledged}
              onClick={() => {
                importToken(chainId, {
                  address: pendingImport.address,
                  symbol: pendingImport.symbol,
                  name: pendingImport.name,
                  decimals: pendingImport.decimals,
                });
                pushRecent(chainId, pendingImport.id);
                onSelect(pendingImport);
                close();
              }}
            >
              Import {pendingImport.symbol}
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal open={open} onClose={close} title="Select a token" className="max-w-md">
      <div className="flex flex-col gap-4">
        <Input
          aria-label="Search by symbol, name or address"
          placeholder="Search name, symbol or paste an address"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        {recent.length > 0 && !query && (
          <div>
            <p className="mb-2 text-xs text-ink-subtle">Recent</p>
            <div className="flex flex-wrap gap-2">
              {recent.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => choose(t)}
                  className="flex items-center gap-1.5 rounded-full border border-line bg-panel py-1 pr-3 pl-1 text-sm hover:border-line-strong"
                >
                  <TokenIcon symbol={t.symbol} size={20} />
                  {t.symbol}
                </button>
              ))}
            </div>
          </div>
        )}

        <ul className="-mx-2 flex max-h-[50dvh] flex-col overflow-y-auto" aria-label="Tokens">
          {list.map((t) => {
            const balance = balances.get(t.id);
            const selected = t.id === selectedId;
            return (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => choose(t)}
                  aria-current={selected || undefined}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition-colors hover:bg-panel-hover",
                    selected && "bg-panel-strong",
                  )}
                >
                  <TokenIcon symbol={t.symbol} size={32} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 font-medium">
                      {t.symbol}
                      {t.kind === "erc20" && !t.verified && <UnverifiedBadge />}
                    </span>
                    <span className="block truncate text-xs text-ink-muted">{t.name}</span>
                  </span>
                  <span className="num text-sm text-ink-muted">
                    {balance !== undefined ? formatTokenAmount(balance, t.decimals) : ""}
                  </span>
                  {selected && <Icon name="check" size={16} className="text-primary" />}
                </button>
              </li>
            );
          })}

          {pastedAddress && !known && (
            <li className="px-2 py-2">
              {lookup.isLoading ? (
                <p className="flex items-center gap-2 text-sm text-ink-muted">
                  <Spinner /> Looking up this address…
                </p>
              ) : pasted ? (
                <button
                  type="button"
                  onClick={() => choose(pasted)}
                  className="flex w-full items-center gap-3 rounded-xl border border-warning/30 px-2 py-2.5 text-left hover:bg-panel-hover"
                >
                  <TokenIcon symbol={pasted.symbol} size={32} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 font-medium">
                      {pasted.symbol} <UnverifiedBadge />
                    </span>
                    <span className="block truncate text-xs text-ink-muted">{pasted.name}</span>
                  </span>
                  <span className="text-sm font-medium text-warning">Import</span>
                </button>
              ) : (
                <p className="text-sm text-ink-muted">
                  No ERC20 token found at this address on {chainLabel(chainId)}.
                </p>
              )}
            </li>
          )}

          {list.length === 0 && !pastedAddress && (
            <li className="px-2 py-6 text-center text-sm text-ink-muted">
              No tokens match "{query}". Paste a token address to import one.
            </li>
          )}
        </ul>
      </div>
    </Modal>
  );
}
