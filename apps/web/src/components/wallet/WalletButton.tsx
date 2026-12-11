import { useState } from "react";
import { useAccount, useBalance, useDisconnect } from "wagmi";
import { Button } from "@/components/ui/Button";
import { Dropdown } from "@/components/ui/Dropdown";
import { Icon } from "@/components/ui/Icon";
import { Skeleton } from "@/components/ui/Skeleton";
import { TokenIcon } from "@/components/ui/TokenIcon";
import { useCopy } from "@/hooks/useCopy";
import { explorerAddressUrl, getChainMeta } from "@/lib/chainMeta";
import { formatTokenAmount, truncateAddress } from "@/lib/format";
import { toast } from "@/stores/toastStore";
import { ConnectModal } from "./ConnectModal";

function NativeBalance({ address, chainId }: { address: `0x${string}`; chainId: number }) {
  const { data, isLoading, isError } = useBalance({ address, chainId });
  if (isLoading) return <Skeleton className="h-4 w-16" />;
  if (isError || !data) return <span className="text-ink-subtle">—</span>;
  return (
    <span className="num">
      {formatTokenAmount(data.value, data.decimals, { maxDecimals: 4 })} {data.symbol}
    </span>
  );
}

export function WalletButton() {
  const [modalOpen, setModalOpen] = useState(false);
  const { address, chainId, status } = useAccount();
  const { disconnect } = useDisconnect();
  const { copy } = useCopy();

  if (status !== "connected" || !address || chainId === undefined) {
    const busy = status === "connecting" || status === "reconnecting";
    return (
      <>
        <Button
          size="md"
          loading={busy}
          loadingLabel={status === "reconnecting" ? "Reconnecting" : "Connecting"}
          leading={<Icon name="wallet" />}
          onClick={() => setModalOpen(true)}
        >
          <span>Connect</span>
        </Button>
        <ConnectModal open={modalOpen} onClose={() => setModalOpen(false)} />
      </>
    );
  }

  const explorerUrl = explorerAddressUrl(chainId, address);
  const supported = getChainMeta(chainId) !== undefined;

  return (
    <Dropdown
      ariaLabel={`Account ${truncateAddress(address)}`}
      triggerClassName="flex h-10 items-center gap-2 rounded-[var(--radius-control)] border border-line bg-panel px-2.5 text-sm transition-colors hover:border-line-strong hover:bg-panel-hover"
      trigger={
        <>
          <TokenIcon symbol={address.slice(2, 6)} size={22} />
          <span className="num">{truncateAddress(address)}</span>
          <Icon name="chevronDown" size={16} className="text-ink-subtle" />
        </>
      }
      header={
        <div className="flex flex-col gap-1">
          <span className="text-xs text-ink-subtle">Connected</span>
          <span className="num text-base text-ink">{truncateAddress(address, 8, 6)}</span>
          <span className="text-sm text-ink-muted">
            {supported ? (
              <NativeBalance address={address} chainId={chainId} />
            ) : (
              "Unsupported network"
            )}
          </span>
        </div>
      }
      items={[
        {
          id: "copy",
          label: "Copy address",
          leading: <Icon name="copy" size={16} />,
          onSelect: () => {
            void copy(address).then((ok) =>
              ok ? toast.success("Address copied") : toast.error("Couldn't copy the address"),
            );
          },
        },
        ...(explorerUrl
          ? [
              {
                id: "explorer",
                label: `View on ${getChainMeta(chainId)?.explorer?.name ?? "explorer"}`,
                leading: <Icon name="external" size={16} />,
                onSelect: () => window.open(explorerUrl, "_blank", "noopener,noreferrer"),
              },
            ]
          : []),
        {
          id: "disconnect",
          label: "Disconnect",
          tone: "danger" as const,
          leading: <Icon name="power" size={16} />,
          onSelect: () => disconnect(),
        },
      ]}
    />
  );
}
