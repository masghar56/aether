import { ROUTES } from "@/routes";
import { Icon } from "@/components/ui/Icon";
import { LogoMark } from "./LogoMark";
import { PageSkeleton } from "./PageSkeleton";

/**
 * Painted by the entry chunk while the app shell (wagmi, viem, react-query, router) downloads:
 * the same header, tab deck, page area and bottom nav boxes as AppLayout, so the real shell
 * replaces it without anything moving. Static: no links, no wallet state.
 */
export function ShellFrame() {
  return (
    <div className="flex min-h-dvh flex-col" aria-busy="true">
      <header className="ambient-opaque sticky top-0 z-40 border-b border-line bg-bg/70 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-2.5 px-4 sm:px-6">
          <LogoMark />
        </div>
        <div className="hidden border-b border-line sm:block">
          <ul className="mx-auto flex max-w-6xl gap-1 px-4 sm:px-6">
            {ROUTES.map((r) => (
              <li
                key={r.path}
                className="flex h-11 items-center gap-2 px-3 font-display text-sm tracking-wide text-ink-muted"
              >
                <Icon name={r.icon} size={16} />
                {r.label}
              </li>
            ))}
          </ul>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-8 pb-28 sm:px-6 sm:pb-12">
        <PageSkeleton />
      </main>
      <div className="glass fixed inset-x-0 bottom-0 z-40 h-14 rounded-none border-x-0 border-b-0 sm:hidden" />
    </div>
  );
}
