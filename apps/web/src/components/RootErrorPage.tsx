import { isRouteErrorResponse, useRouteError } from "react-router";

/** Last-resort error screen if the layout itself fails (route errors are caught per page). */
export function RootErrorPage() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : "Unknown error";
  return (
    <div role="alert" className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-3 p-6">
      <h1 className="font-display text-2xl font-semibold text-negative">Aether failed to load</h1>
      <p className="num rounded-lg bg-negative-soft p-3 text-sm break-words text-negative">
        {message}
      </p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="w-fit font-medium text-primary hover:text-primary-strong"
      >
        Reload
      </button>
    </div>
  );
}
