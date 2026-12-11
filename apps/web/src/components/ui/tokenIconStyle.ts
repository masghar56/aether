/**
 * Deterministic token glyph style from a symbol: no remote images, the same symbol always gets
 * the same colors on every chain. FNV-1a hash → two hues (teal/indigo-leaning palette).
 */
export function hashSymbol(symbol: string): number {
  let h = 0x811c9dc5;
  for (const ch of symbol.toUpperCase()) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

export function tokenIconStyle(symbol: string): { from: string; to: string; glyph: string } {
  const h = hashSymbol(symbol);
  const hue1 = h % 360;
  const hue2 = (hue1 + 40 + ((h >>> 9) % 80)) % 360;
  const clean = symbol.replace(/[^a-z0-9]/gi, "").toUpperCase();
  // Wrapped tokens (WETH, WBTC…) keep their meaningful letters.
  const glyph = (clean.length > 3 && clean.startsWith("W") ? clean.slice(1) : clean).slice(0, 3);
  return {
    from: `hsl(${hue1} 70% 58%)`,
    to: `hsl(${hue2} 72% 42%)`,
    glyph: glyph || "?",
  };
}
