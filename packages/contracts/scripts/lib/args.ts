/** Minimal argv parsing for our scripts: `--flag` and `--key value` / `--key=value`. */
export function parseArgs(argv: readonly string[] = process.argv.slice(2)) {
  const flags = new Set<string>();
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === undefined || !a.startsWith("--")) continue;
    const [key, inline] = a.slice(2).split("=", 2) as [string, string | undefined];
    const next = argv[i + 1];
    if (inline !== undefined) values.set(key, inline);
    else if (next !== undefined && !next.startsWith("--")) {
      values.set(key, next);
      i++;
    } else flags.add(key);
  }
  return {
    has: (k: string) => flags.has(k) || values.has(k),
    get: (k: string) => values.get(k),
    int: (k: string, fallback: number) => {
      const v = values.get(k);
      if (v === undefined) return fallback;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0) throw new Error(`--${k} must be a non-negative integer`);
      return n;
    },
  };
}
