import { useId } from "react";
import { tokenIconStyle } from "./tokenIconStyle";

/** A token's icon, generated from its symbol (no remote images). */
export function TokenIcon({ symbol, size = 28 }: { symbol: string; size?: number }) {
  const { from, to, glyph } = tokenIconStyle(symbol);
  const gradientId = useId();
  const fontSize = glyph.length >= 3 ? 8.5 : glyph.length === 2 ? 11 : 14;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      role="img"
      aria-label={symbol}
      className="shrink-0"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={from} />
          <stop offset="1" stopColor={to} />
        </linearGradient>
      </defs>
      <circle cx="16" cy="16" r="15.5" fill={`url(#${gradientId})`} />
      <circle cx="16" cy="16" r="15" fill="none" stroke="rgb(255 255 255 / 0.25)" />
      <text
        x="16"
        y="16"
        dy="0.35em"
        textAnchor="middle"
        fontFamily="var(--font-display)"
        fontWeight="600"
        fontSize={fontSize}
        fill="#05070e"
      >
        {glyph}
      </text>
    </svg>
  );
}
