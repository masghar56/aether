import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Panel } from "@/components/ui/Panel";

interface State {
  error: Error | null;
}

/**
 * Catches render errors in one route so the shell (rail, nav, wallet) keeps working. AppLayout
 * keys it by pathname, so moving to another page clears the error.
 */
export class RouteErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Route crashed:", error, info.componentStack);
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <Panel role="alert" className="mx-auto max-w-lg">
        <div className="flex items-center gap-2 text-negative">
          <Icon name="alert" />
          <h1 className="font-display text-lg font-semibold">This page hit an error</h1>
        </div>
        <p className="num mt-3 rounded-lg bg-negative-soft p-3 text-xs break-words text-negative">
          {error.message}
        </p>
        <Button className="mt-4" variant="ghost" onClick={() => this.setState({ error: null })}>
          Try again
        </Button>
      </Panel>
    );
  }
}
