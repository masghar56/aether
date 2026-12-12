import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import type { core } from "zod/mini";
import {
  deploymentSchema,
  deploymentStateSchema,
  type Deployment,
  type DeploymentState,
} from "../../config/deployment";

export const DEFAULT_DEPLOYMENTS_DIR = path.resolve(__dirname, "../../deployments");

export function deploymentPath(dir: string, chainId: number): string {
  return path.join(dir, `${chainId}.json`);
}

/** Reads a (possibly partial) deployment state, or undefined if none exists yet. */
export function readState(dir: string, chainId: number): DeploymentState | undefined {
  const file = deploymentPath(dir, chainId);
  if (!fs.existsSync(file)) return undefined;
  return deploymentStateSchema.parse(JSON.parse(fs.readFileSync(file, "utf8")));
}

/** "path.to.field: message" per zod issue, so a bad file names the field that's wrong. */
export function describeIssues(error: core.$ZodError): string {
  return error.issues
    .map((i) => `    ${i.path.length > 0 ? i.path.join(".") : "(root)"}: ${i.message}`)
    .join("\n");
}

export interface LoadStateOptions {
  /**
   * Local chain: an unreadable file is moved aside and the deploy starts fresh. Anything else
   * (a public chain) refuses, because redeploying over real contracts would orphan them.
   */
  isLocal: boolean;
  warn?: (line: string) => void;
}

/**
 * The deploy's loader. Like readState, but an invalid file (bad JSON or failing the schema):
 *   - on the local chain: warns (file + bad fields), renames it to `<id>.invalid-<ts>.json`,
 *     and returns undefined, so the deploy starts fresh. A stale local file never blocks a deploy.
 *   - on a public chain: throws, telling the user to inspect the file. Nothing is touched.
 */
export function loadStateForDeploy(
  dir: string,
  chainId: number,
  opts: LoadStateOptions,
): DeploymentState | undefined {
  const file = deploymentPath(dir, chainId);
  if (!fs.existsSync(file)) return undefined;
  let problem: string;
  try {
    const parsed = deploymentStateSchema.safeParse(JSON.parse(fs.readFileSync(file, "utf8")));
    if (parsed.success) return parsed.data;
    problem = describeIssues(parsed.error);
  } catch (err) {
    problem = `    (not valid JSON) ${err instanceof Error ? err.message : String(err)}`;
  }
  if (!opts.isLocal) {
    throw new Error(
      `${file} failed validation:\n${problem}\n` +
        `  This is a public chain, so the deploy will not start over on its own: the file may ` +
        `describe real contracts. Inspect it, fix it, or move it away deliberately.`,
    );
  }
  const aside = file.replace(/\.json$/, `.invalid-${Date.now()}.json`);
  fs.renameSync(file, aside);
  const warn = opts.warn ?? ((l: string) => console.warn(l));
  warn(`⚠ ${file} failed validation:\n${problem}`);
  warn(`  Local chain: moved it to ${path.basename(aside)} and starting a fresh deploy.`);
  return undefined;
}

/** Reads a finished deployment; throws with the file name if it's missing, partial or malformed. */
export function readDeployment(dir: string, chainId: number): Deployment {
  const file = deploymentPath(dir, chainId);
  if (!fs.existsSync(file)) throw new Error(`No deployment at ${file}. Run the deploy first.`);
  const parsed = deploymentSchema.safeParse(JSON.parse(fs.readFileSync(file, "utf8")));
  if (!parsed.success) {
    throw new Error(`${file} is not a complete deployment:\n${parsed.error.message}`);
  }
  return parsed.data;
}

/**
 * Atomic write (temp file + rename), so a crash mid-write can never leave a truncated JSON that
 * would block the next resume.
 */
export function writeJson(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n");
  fs.renameSync(tmp, file);
}

/** Short HEAD hash, with "-dirty" if the working tree has uncommitted changes. */
export function gitCommit(): string {
  try {
    const hash = execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
    const dirty =
      execSync("git status --porcelain", { stdio: ["ignore", "pipe", "ignore"] })
        .toString()
        .trim().length > 0;
    return dirty ? `${hash}-dirty` : hash;
  } catch {
    return "unknown";
  }
}
