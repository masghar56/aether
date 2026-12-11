import { NavLink } from "react-router";
import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/cn";
import { ROUTES } from "@/routes";

/** Desktop tab deck under the top rail (≥ 640px). */
export function TabDeck() {
  return (
    <nav aria-label="Primary" className="hidden border-b border-line sm:block">
      <ul className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 sm:px-6">
        {ROUTES.map((r) => (
          <li key={r.path}>
            <NavLink
              to={r.path}
              className={({ isActive }) =>
                cn(
                  "relative flex h-11 items-center gap-2 px-3 font-display text-sm tracking-wide whitespace-nowrap transition-colors",
                  "after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full",
                  isActive
                    ? "text-ink after:bg-primary after:shadow-[0_0_12px_var(--color-glow)]"
                    : "text-ink-muted hover:text-ink",
                )
              }
            >
              <Icon name={r.icon} size={16} />
              {r.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Fixed bottom nav on phones (< 640px), clear of the home indicator via safe-area padding. */
export function BottomNav() {
  return (
    <nav
      aria-label="Primary"
      className="glass safe-bottom fixed inset-x-0 bottom-0 z-40 rounded-none border-x-0 border-b-0 bg-bg/85 sm:hidden"
    >
      <ul className="flex overflow-x-auto">
        {ROUTES.map((r) => (
          <li key={r.path} className="min-w-[4.25rem] flex-1">
            <NavLink
              to={r.path}
              className={({ isActive }) =>
                cn(
                  "flex h-14 flex-col items-center justify-center gap-1 text-[0.7rem] transition-colors",
                  isActive ? "text-primary" : "text-ink-muted",
                )
              }
            >
              <Icon name={r.icon} size={20} />
              {r.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
