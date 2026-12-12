import { NavLink } from "react-router";
import { m } from "framer-motion";
import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/cn";
import { preloadPage } from "@/pages/lazyPages";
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
              onPointerEnter={() => preloadPage(r.path)}
              onFocus={() => preloadPage(r.path)}
              onTouchStart={() => preloadPage(r.path)}
              className={({ isActive }) =>
                cn(
                  "relative flex h-11 items-center gap-2 px-3 font-display text-sm tracking-wide whitespace-nowrap",
                  isActive ? "text-ink" : "text-ink-muted hover:text-ink",
                )
              }
            >
              {({ isActive }) => (
                <>
                  <Icon name={r.icon} size={16} />
                  {r.label}
                  {isActive && (
                    // One indicator, shared across tabs: it slides to the new tab (layout = transform).
                    <m.span
                      layoutId="tabdeck-indicator"
                      aria-hidden="true"
                      className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary shadow-[0_0_12px_var(--color-glow)]"
                      transition={{ type: "spring", stiffness: 520, damping: 42 }}
                    />
                  )}
                </>
              )}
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
      {/* Every tab fits a 360px phone: 8 equal columns, no hidden horizontal scroll. */}
      <ul
        className="grid"
        style={{ gridTemplateColumns: `repeat(${ROUTES.length}, minmax(0, 1fr))` }}
      >
        {ROUTES.map((r) => (
          <li key={r.path} className="min-w-0">
            <NavLink
              to={r.path}
              onPointerEnter={() => preloadPage(r.path)}
              onFocus={() => preloadPage(r.path)}
              onTouchStart={() => preloadPage(r.path)}
              className={({ isActive }) =>
                cn(
                  "relative flex h-14 flex-col items-center justify-center gap-1 text-[0.6rem] leading-none tracking-tight",
                  isActive ? "text-primary" : "text-ink-muted",
                )
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <m.span
                      layoutId="bottomnav-indicator"
                      aria-hidden="true"
                      className="absolute inset-x-1.5 inset-y-1.5 rounded-xl bg-primary-soft"
                      transition={{ type: "spring", stiffness: 520, damping: 42 }}
                    />
                  )}
                  <Icon name={r.icon} size={18} className="relative" />
                  <span className="relative max-w-full truncate">{r.label}</span>
                </>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
