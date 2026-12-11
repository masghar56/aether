import { Link } from "react-router";
import { Panel } from "@/components/ui/Panel";

export default function NotFoundPage() {
  return (
    <Panel className="mx-auto max-w-md text-center">
      <h1 className="font-display text-2xl font-semibold">Page not found</h1>
      <p className="mt-2 text-ink-muted">There's nothing at this address.</p>
      <Link
        to="/swap"
        className="mt-4 inline-block font-medium text-primary hover:text-primary-strong"
      >
        Go to Swap
      </Link>
    </Panel>
  );
}
