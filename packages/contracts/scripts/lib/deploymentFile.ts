import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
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
