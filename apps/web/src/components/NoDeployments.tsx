import { Panel } from "@/components/ui/Panel";

/**
 * Shown when src/generated has no deployment at all. Chains are derived from deployments, so
 * there's nothing to connect to. A developer-facing screen: it only appears before the first
 * deploy has been exported.
 */
export function NoDeployments() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center p-6">
      <Panel>
        <h1 className="font-display text-2xl font-semibold tracking-wide">No deployments found</h1>
        <p className="mt-2 text-ink-muted">
          The app only offers chains Aether is deployed on, and none has been exported yet.
        </p>
        <pre
          tabIndex={0}
          className="num mt-4 overflow-x-auto rounded-xl bg-bg-raised p-4 text-sm text-ink-muted"
        >
          {`pnpm contracts node                  # terminal 1
pnpm contracts deploy:local --yes    # terminal 2
pnpm contracts export-abis --local`}
        </pre>
      </Panel>
    </div>
  );
}
