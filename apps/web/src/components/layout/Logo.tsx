import { Link } from "react-router";

export function Logo() {
  return (
    <Link to="/swap" className="flex items-center gap-2.5" aria-label="Aether home">
      <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
        <defs>
          <linearGradient id="aether-mark" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="var(--color-primary)" />
            <stop offset="1" stopColor="var(--color-secondary)" />
          </linearGradient>
        </defs>
        <path
          d="M16 2 29 26H3z"
          fill="none"
          stroke="url(#aether-mark)"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        <path d="M9.5 19h13" stroke="url(#aether-mark)" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
      <span className="hidden font-display text-lg font-semibold tracking-[0.18em] sm:inline">
        AETHER
      </span>
    </Link>
  );
}
