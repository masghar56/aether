/**
 * Reads deployments/<chainId>.json from packages/contracts. The keeper keeps its own reader and
 * argv parser: @aether/contracts only exports config/*, and phase 13 doesn't touch that package's
 * manifest. Parsing goes through the same deploymentSchema the web app uses.
 */
import fs from "node:fs";
import path from "node:path";
import { deploymentSchema, type Deployment } from "@aether/contracts/config/deployment";

export const DEFAULT_DEPLOYMENTS_DIR = path.resolve(__dirname, "../../contracts/deployments");

export function readDeployment(dir: string, chainId: number): Deployment {
  const file = path.join(dir, `${chainId}.json`);
  if (!fs.existsSync(file)) throw new Error(`No deployment at ${file}. Run the deploy first.`);
  const parsed = deploymentSchema.safeParse(JSON.parse(fs.readFileSync(file, "utf8")));
  if (!parsed.success) {
    throw new Error(`${file} is not a complete deployment:\n${parsed.error.message}`);
  }
  return parsed.data;
}

/** Minimal argv parsing: `--flag` and `--key value` / `--key=value`. */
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
      if (!Number.isInteger(n) || n <= 0) throw new Error(`--${k} must be a positive integer`);
      return n;
    },
  };
}
