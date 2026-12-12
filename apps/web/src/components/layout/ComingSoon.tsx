import { Icon } from "@/components/ui/Icon";
import { Panel } from "@/components/ui/Panel";
import { getRoute } from "@/routes";

/**
 * Placeholder for a page that isn't built yet. Deliberately shows no numbers or sample data:
 * it says what will be here and which phase builds it.
 */
export function ComingSoon({ path }: { path: string }) {
  const route = getRoute(path);
  const badge =
    route.phase === null
      ? null
      : route.phase === "deferred"
        ? "Deferred"
        : `Coming in phase ${route.phase}`;
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-display text-3xl font-semibold tracking-wide">{route.label}</h1>
        {badge && (
          <span className="rounded-full border border-secondary/40 bg-secondary-soft px-2.5 py-0.5 text-xs font-medium text-secondary">
            {badge}
          </span>
        )}
      </div>
      <Panel aria-label={`${route.label} placeholder`}>
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-line-strong px-6 py-14 text-center">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-panel-strong text-primary">
            <Icon name={route.icon} size={24} />
          </span>
          <p className="max-w-md text-ink-muted">{route.summary}</p>
          <p className="text-xs text-ink-subtle">
            Placeholder: this page has no functionality yet.
          </p>
        </div>
      </Panel>
    </div>
  );
}
