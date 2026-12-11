import { useConnect, useConnectors, type Connector } from "wagmi";
import { Modal } from "@/components/ui/Modal";
import { Icon } from "@/components/ui/Icon";
import { Spinner } from "@/components/ui/Spinner";
import { TokenIcon } from "@/components/ui/TokenIcon";
import { isUserRejection, walletErrorMessage } from "@/lib/walletErrors";
import { cn } from "@/lib/cn";

const METAMASK_DOWNLOAD = "https://metamask.io/download/";

/** Splits wagmi's connectors into browser wallets (EIP-6963 or legacy) and the rest. */
function groupConnectors(connectors: readonly Connector[]) {
  // EIP-6963 wallets are type "injected" with their own id (rdns); the generic one is "injected".
  const discovered = connectors.filter((c) => c.type === "injected" && c.id !== "injected");
  const legacyInjected = connectors.find((c) => c.id === "injected");
  const hasLegacyProvider = typeof window !== "undefined" && "ethereum" in window;
  const browser =
    discovered.length > 0
      ? discovered
      : legacyInjected && hasLegacyProvider
        ? [legacyInjected]
        : [];
  const other = connectors.filter((c) => c.type !== "injected");
  return { browser, other };
}

function ConnectorIcon({ connector }: { connector: Connector }) {
  // EIP-6963 icons are data: URIs supplied by the wallet itself; never fetch remote images.
  if (connector.icon?.startsWith("data:image/")) {
    return <img src={connector.icon} alt="" className="size-7 rounded-lg" />;
  }
  return <TokenIcon symbol={connector.name} size={28} />;
}

export function ConnectModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const connectors = useConnectors();
  const { connect, isPending, variables, error, reset } = useConnect({
    mutation: { onSuccess: () => onClose() },
  });
  const { browser, other } = groupConnectors(connectors);
  const pendingId = isPending ? (variables?.connector as Connector | undefined)?.uid : undefined;

  function close() {
    reset();
    onClose();
  }

  const option = (c: Connector) => (
    <li key={c.uid}>
      <button
        type="button"
        disabled={isPending}
        onClick={() => connect({ connector: c })}
        className={cn(
          "flex w-full items-center gap-3 rounded-xl border border-line bg-panel px-3 py-2.5 text-left transition-colors",
          "hover:border-line-strong hover:bg-panel-hover disabled:cursor-wait disabled:opacity-60",
        )}
      >
        <ConnectorIcon connector={c} />
        <span className="flex-1 font-medium">{c.name}</span>
        {pendingId === c.uid && <Spinner label={`Connecting to ${c.name}`} />}
      </button>
    </li>
  );

  return (
    <Modal open={open} onClose={close} title="Connect a wallet" description="Testnets only.">
      <div className="flex flex-col gap-5">
        <section aria-labelledby="browser-wallets">
          <h3
            id="browser-wallets"
            className="mb-2 text-xs font-medium tracking-wider text-ink-subtle uppercase"
          >
            Browser wallets
          </h3>
          {browser.length > 0 ? (
            <ul className="flex flex-col gap-2">{browser.map(option)}</ul>
          ) : (
            <div className="rounded-xl border border-dashed border-line-strong p-4 text-sm">
              <p className="font-medium">No wallet found in this browser</p>
              <p className="mt-1 text-ink-muted">
                Install a browser wallet, then reload this page.
              </p>
              <a
                href={METAMASK_DOWNLOAD}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-flex items-center gap-1.5 font-medium text-primary hover:text-primary-strong"
              >
                Get MetaMask <Icon name="external" size={14} />
              </a>
            </div>
          )}
        </section>
        {other.length > 0 && (
          <section aria-labelledby="other-wallets">
            <h3
              id="other-wallets"
              className="mb-2 text-xs font-medium tracking-wider text-ink-subtle uppercase"
            >
              Other options
            </h3>
            <ul className="flex flex-col gap-2">{other.map(option)}</ul>
          </section>
        )}
        {error && !isUserRejection(error) && (
          <p role="alert" className="rounded-xl bg-negative-soft px-3 py-2 text-sm text-negative">
            {walletErrorMessage(error)}
          </p>
        )}
        {error && isUserRejection(error) && (
          <p className="text-sm text-ink-muted">Connection request was rejected in the wallet.</p>
        )}
      </div>
    </Modal>
  );
}
