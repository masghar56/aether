import { Dropdown } from "@/components/ui/Dropdown";
import { Icon } from "@/components/ui/Icon";
import { Spinner } from "@/components/ui/Spinner";
import { useActiveChainId } from "@/hooks/useActiveChainId";
import { useSwitchToChain } from "@/hooks/useSwitchToChain";
import { chainLabel, getChainMeta } from "@/lib/chainMeta";
import { DEPLOYED_CHAINS } from "@/lib/deployedChains";
import { ChainDot } from "./ChainDot";

export function ChainSwitcher() {
  const activeId = useActiveChainId();
  const { switchTo, pendingChainId } = useSwitchToChain();
  const active = DEPLOYED_CHAINS.find((c) => c.id === activeId);
  const pending = pendingChainId !== undefined ? getChainMeta(pendingChainId) : undefined;

  const trigger = pending ? (
    <>
      <Spinner className="size-3.5 text-ink-muted" />
      <span className="hidden sm:inline">Switching to {pending.name}…</span>
    </>
  ) : active ? (
    <>
      <ChainDot accent={active.accent} />
      <span className="hidden sm:inline">{active.name}</span>
      <Icon name="chevronDown" size={16} className="text-ink-subtle" />
    </>
  ) : (
    <>
      <Icon name="alert" size={16} className="text-warning" />
      <span className="hidden text-warning sm:inline">Unsupported network</span>
      <Icon name="chevronDown" size={16} className="text-ink-subtle" />
    </>
  );

  return (
    <Dropdown
      selectable
      ariaLabel={
        pending
          ? `Switching to ${pending.name}`
          : `Network: ${active?.name ?? `${chainLabel(activeId)} (unsupported)`}`
      }
      triggerClassName="flex h-10 items-center gap-2 rounded-[var(--radius-control)] border border-line bg-panel px-3 text-sm transition-colors hover:border-line-strong hover:bg-panel-hover aria-busy:cursor-wait"
      trigger={trigger}
      items={DEPLOYED_CHAINS.map((c) => ({
        id: String(c.id),
        label: c.name,
        selected: c.id === activeId,
        disabled: pendingChainId !== undefined,
        leading: <ChainDot accent={c.accent} />,
        trailing:
          c.id === pendingChainId ? (
            <Spinner className="size-3.5" />
          ) : c.id === activeId ? (
            <Icon name="check" size={16} className="text-primary" />
          ) : null,
        onSelect: () => {
          if (c.id !== activeId) switchTo(c.id);
        },
      }))}
    />
  );
}
